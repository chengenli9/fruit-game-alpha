-- ============ Tables ============

-- One row per player, holds the name shown on the leaderboard.
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  player_name text not null check (char_length(player_name) between 3 and 16
                                   and player_name ~ '^[A-Za-z0-9_]+$'),
  created_at  timestamptz not null default now()
);

-- One row per game started. Start time is set by the server, so it can't be faked.
create table public.games (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  started_at   timestamptz not null default now(),
  submitted_at timestamptz
);
create index on public.games (user_id, started_at desc);

-- Accepted scores. Only the Edge Function inserts here.
create table public.scores (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  game_id     uuid not null unique references public.games(id) on delete cascade,
  score       integer not null check (score >= 0),
  duration_s  integer not null,
  created_at  timestamptz not null default now()
);
create index on public.scores (score desc);
create index on public.scores (user_id, created_at desc);

-- ============ Row level security ============
alter table public.profiles enable row level security;
alter table public.games    enable row level security;
alter table public.scores   enable row level security;

-- Everyone can read names and scores (needed for the leaderboard).
create policy "profiles are public" on public.profiles for select using (true);
create policy "scores are public"   on public.scores   for select using (true);

-- Players may change their own name only.
create policy "update own profile" on public.profiles for update
  to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- No insert/update/delete policies on scores or games: the browser can't write them.
-- The Edge Function uses the secret key, which bypasses RLS.

-- ============ Grants (API access was not auto-granted) ============
grant select on public.profiles, public.scores to anon, authenticated;
grant update (player_name) on public.profiles to authenticated;
-- The Edge Function's secret key skips RLS but still needs table rights,
-- because API access isn't granted automatically on this project.
grant select, insert, update on public.games, public.scores, public.profiles to service_role;
grant usage on all sequences in schema public to service_role;

-- ============ Leaderboard view ============
-- Each player's best score, highest first.
create view public.top_scores with (security_invoker = true) as
select p.player_name, best.user_id, best.score, best.created_at
from (
  select distinct on (user_id) user_id, score, created_at
  from public.scores
  order by user_id, score desc, created_at asc
) best
join public.profiles p on p.id = best.user_id
order by best.score desc, best.created_at asc;

grant select on public.top_scores to anon, authenticated;

-- ============ Auto-create a profile on sign up ============
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  raw  text := coalesce(new.raw_user_meta_data->>'player_name',
                        new.raw_user_meta_data->>'user_name',      -- GitHub
                        new.raw_user_meta_data->>'name',           -- Google
                        'Player');
  name text := left(regexp_replace(raw, '[^A-Za-z0-9_]', '', 'g'), 12);
begin
  if char_length(name) < 3 then name := 'Player'; end if;
  -- add a short suffix so names don't clash
  name := name || '_' || substr(replace(new.id::text, '-', ''), 1, 3);
  insert into public.profiles (id, player_name) values (new.id, name);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- ============ Account changes (docs/account-changes-guide.md) ============
-- One player per name, case-insensitive ("Chengen" and "chengen" clash).
create unique index if not exists profiles_player_name_unique
  on public.profiles (lower(player_name));

-- Lets the sign-up form ask "is this name free?" without exposing anything else.
create or replace function public.is_name_available(name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select name ~ '^[A-Za-z0-9_]{3,16}$'
     and not exists (
       select 1 from public.profiles p where lower(p.player_name) = lower(name)
     );
$$;

revoke all on function public.is_name_available(text) from public;
grant execute on function public.is_name_available(text) to anon, authenticated;

-- Replaces the old trigger function (same trigger keeps using it).
-- Email sign-ups: keep the typed name exactly, and refuse it if taken.
-- Google/GitHub sign-ups: build a name from the account and add a suffix
-- until it's free, so OAuth logins never fail.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  typed text := new.raw_user_meta_data->>'player_name';
  base  text;
  name  text;
  n     int := 0;
begin
  if typed is not null then
    if typed !~ '^[A-Za-z0-9_]{3,16}$' then
      raise exception 'player_name_invalid';
    end if;
    if exists (select 1 from public.profiles p where lower(p.player_name) = lower(typed)) then
      raise exception 'player_name_taken';
    end if;
    insert into public.profiles (id, player_name) values (new.id, typed);
    return new;
  end if;

  base := left(regexp_replace(
            coalesce(new.raw_user_meta_data->>'user_name',   -- GitHub
                     new.raw_user_meta_data->>'name',        -- Google
                     'Player'),
            '[^A-Za-z0-9_]', '', 'g'), 12);
  if char_length(base) < 3 then base := 'Player'; end if;

  name := base;
  while exists (select 1 from public.profiles p where lower(p.player_name) = lower(name)) loop
    n := n + 1;
    name := base || '_' || substr(md5(new.id::text || n), 1, 3);
  end loop;

  insert into public.profiles (id, player_name) values (new.id, name);
  return new;
end $$;


-- ============ Choose your name (docs/player-name-and-bug-fixes-guide.md) ============
-- Email sign-ups: keep the typed name exactly, and refuse it if taken.
-- Google/GitHub sign-ups: no name was typed, so don't invent one. The game sees
-- there is no profile yet and asks for a name.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  typed text := new.raw_user_meta_data->>'player_name';
begin
  if typed is null then
    return new;
  end if;
  if typed !~ '^[A-Za-z0-9_]{3,16}$' then
    raise exception 'player_name_invalid';
  end if;
  if exists (select 1 from public.profiles p where lower(p.player_name) = lower(typed)) then
    raise exception 'player_name_taken';
  end if;
  insert into public.profiles (id, player_name) values (new.id, typed);
  return new;
end $$;

-- Recreate the trigger too, in case it's missing from the live database.
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Signed-in players may create their own profile row, and only their own.
-- The table's check and unique index still enforce the name rules.
drop policy if exists "create own profile" on public.profiles;
create policy "create own profile" on public.profiles for insert
  to authenticated with check (auth.uid() = id);
grant insert (id, player_name) on public.profiles to authenticated;
