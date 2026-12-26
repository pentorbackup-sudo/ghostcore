-- Ghost Core: profile data and linked provider accounts.
-- Run in the Supabase SQL Editor or with `supabase db push`.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_username_length check (username is null or char_length(username) between 1 and 80),
  constraint profiles_display_name_length check (display_name is null or char_length(display_name) between 1 and 80)
);

create table if not exists public.linked_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  provider text not null,
  provider_user_id text not null,
  provider_username text,
  linked_at timestamptz not null default now(),
  constraint linked_accounts_provider_allowed check (provider in ('discord')),
  constraint linked_accounts_provider_identity_unique unique (provider, provider_user_id),
  constraint linked_accounts_user_provider_unique unique (user_id, provider)
);

create table if not exists public.user_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  preferences jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint user_settings_preferences_object check (jsonb_typeof(preferences) = 'object')
);

create index if not exists linked_accounts_user_id_idx on public.linked_accounts (user_id);

alter table public.profiles enable row level security;
alter table public.linked_accounts enable row level security;
alter table public.user_settings enable row level security;

drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles
  for update to authenticated using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "Users can read own linked accounts" on public.linked_accounts;
create policy "Users can read own linked accounts" on public.linked_accounts
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Users can add own linked accounts" on public.linked_accounts;
create policy "Users can add own linked accounts" on public.linked_accounts
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users can remove own linked accounts" on public.linked_accounts;
create policy "Users can remove own linked accounts" on public.linked_accounts
  for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Users can read own settings" on public.user_settings;
create policy "Users can read own settings" on public.user_settings
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Users can create own settings" on public.user_settings;
create policy "Users can create own settings" on public.user_settings
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users can update own settings" on public.user_settings;
create policy "Users can update own settings" on public.user_settings
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username, display_name, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'user_name', new.raw_user_meta_data ->> 'preferred_username'),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill profiles for auth users that existed before this migration.
insert into public.profiles (id, username, display_name, avatar_url)
select
  u.id,
  coalesce(u.raw_user_meta_data ->> 'user_name', u.raw_user_meta_data ->> 'preferred_username'),
  coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name'),
  u.raw_user_meta_data ->> 'avatar_url'
from auth.users as u
on conflict (id) do nothing;
