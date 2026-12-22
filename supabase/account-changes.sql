-- Account changes: unique player names, name check, new sign-up trigger.
-- Run in Supabase -> SQL Editor AFTER this check returns no rows:
--   select lower(player_name) as name, count(*)
--   from public.profiles group by 1 having count(*) > 1;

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
