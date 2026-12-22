-- Google/GitHub players choose their own player name.
-- Run in Supabase -> SQL Editor (after account-changes.sql). Safe to run more than once.
--
-- To see which accounts have no profile right now:
--   select u.id, u.email, u.created_at from auth.users u
--   left join public.profiles p on p.id = u.id where p.id is null;
-- Those players are asked for a name the next time they open the game.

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
