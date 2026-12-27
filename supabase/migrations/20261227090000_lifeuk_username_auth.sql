-- Add a private username mapping to the existing per-user Life in the UK profile table.
alter table public.lifeuk_profiles
  add column if not exists username text;

create unique index if not exists lifeuk_profiles_username_unique
  on public.lifeuk_profiles (username)
  where username is not null;

alter table public.lifeuk_profiles
  drop constraint if exists lifeuk_profiles_username_format;
alter table public.lifeuk_profiles
  add constraint lifeuk_profiles_username_format
  check (username is null or (username = lower(username) and username ~ '^[a-z0-9_]{3,24}$'));

alter table public.lifeuk_profiles enable row level security;

create or replace function public.sync_lifeuk_username()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  chosen_username text;
  chosen_name text;
begin
  chosen_username := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  chosen_name := coalesce(new.raw_user_meta_data ->> 'display_name', '');
  if chosen_username <> '' then
    insert into public.lifeuk_profiles(user_id, display_name, username)
    values (new.id, chosen_name, chosen_username)
    on conflict (user_id) do update set username = excluded.username;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_lifeuk_username on auth.users;
create trigger on_auth_user_lifeuk_username
after insert or update on auth.users
for each row execute procedure public.sync_lifeuk_username();

insert into public.lifeuk_profiles(user_id, display_name, username)
select id, coalesce(raw_user_meta_data ->> 'display_name', ''), lower(raw_user_meta_data ->> 'username')
from auth.users
where coalesce(raw_user_meta_data ->> 'username', '') ~* '^[a-z0-9_]{3,24}$'
on conflict (user_id) do update set username = excluded.username;
