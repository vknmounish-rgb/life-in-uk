-- Private username directory for secure username-based sign-in.
create table if not exists public.lifeuk_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  created_at timestamptz not null default now(),
  constraint lifeuk_profiles_username_format check (username = lower(username) and username ~ '^[a-z0-9_]{3,24}$')
);
alter table public.lifeuk_profiles enable row level security;
revoke all on public.lifeuk_profiles from anon, authenticated;

create or replace function public.sync_lifeuk_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  chosen_username text;
begin
  chosen_username := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  if chosen_username <> '' then
    insert into public.lifeuk_profiles(user_id, username)
    values (new.id, chosen_username)
    on conflict (user_id) do update set username = excluded.username;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_lifeuk_profile on auth.users;
create trigger on_auth_user_lifeuk_profile
after insert or update of raw_user_meta_data on auth.users
for each row execute procedure public.sync_lifeuk_profile();

-- Backfill usernames already present in auth user metadata, without exposing email addresses.
insert into public.lifeuk_profiles(user_id, username)
select id, lower(raw_user_meta_data ->> 'username')
from auth.users
where coalesce(raw_user_meta_data ->> 'username', '') ~* '^[a-z0-9_]{3,24}$'
on conflict do nothing;
