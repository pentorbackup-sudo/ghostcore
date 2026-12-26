-- Ghost Core access is granted by Discord user ID, never by a mutable username.

create table if not exists public.access_grants (
  discord_user_id text primary key,
  granted_at timestamptz not null default now(),
  note text,
  constraint access_grants_discord_user_id_format
    check (discord_user_id ~ '^[0-9]{17,20}$')
);

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.access_grants'::regclass
      and conname = 'access_grants_discord_user_id_format'
  ) then
    alter table public.access_grants
      add constraint access_grants_discord_user_id_format
      check (discord_user_id ~ '^[0-9]{17,20}$');
  end if;
end;
$$;

alter table public.access_grants enable row level security;
revoke all on table public.access_grants from public, anon, authenticated;

create or replace function public.has_ghostcore_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.identities as discord_identity
    join public.access_grants as grant_record
      on grant_record.discord_user_id = discord_identity.provider_id
    where discord_identity.user_id = (select auth.uid())
      and discord_identity.provider = 'discord'
  );
$$;

revoke all on function public.has_ghostcore_access() from public, anon;
grant execute on function public.has_ghostcore_access() to authenticated;

-- Supabase can invoke this function as a Before User Created Auth Hook.
-- Missing Discord identity data is rejected rather than implicitly approved.
create or replace function public.ghostcore_before_user_created(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  provider text;
  v_discord_user_id text;
begin
  provider := event #>> '{user,app_metadata,provider}';
  if provider is distinct from 'discord' then
    return '{}'::jsonb;
  end if;

  if jsonb_typeof(event #> '{user,identities}') is distinct from 'array' then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'message', 'Die Discord-ID konnte nicht geprüft werden. Bitte wende dich an den Administrator.',
        'http_code', 403
      )
    );
  end if;

  select coalesce(
      identity_record ->> 'provider_id',
      identity_record -> 'identity_data' ->> 'provider_id'
    )
    into v_discord_user_id
  from jsonb_array_elements(event #> '{user,identities}') as identities(identity_record)
  where identity_record ->> 'provider' = 'discord'
  limit 1;

  if v_discord_user_id is null
    or v_discord_user_id !~ '^[0-9]{17,20}$'
    or not exists (
      select 1
      from public.access_grants as grant_record
      where grant_record.discord_user_id = v_discord_user_id
    )
  then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'message', 'Dein Discord-Konto wurde noch nicht freigeschaltet. Bitte wende dich an den Administrator.',
        'http_code', 403
      )
    );
  end if;

  return '{}'::jsonb;
end;
$$;

revoke all on function public.ghostcore_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.ghostcore_before_user_created(jsonb) to supabase_auth_admin;

-- Profiles are created by the desktop app only after the access check succeeds.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  return new;
end;
$$;

alter table public.profiles enable row level security;
alter table public.linked_accounts enable row level security;
alter table public.user_settings enable row level security;

drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id and (select public.has_ghostcore_access()));

drop policy if exists "Users can create own profile" on public.profiles;
create policy "Users can create own profile" on public.profiles
  for insert to authenticated
  with check ((select auth.uid()) = id and (select public.has_ghostcore_access()));

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id and (select public.has_ghostcore_access()))
  with check ((select auth.uid()) = id and (select public.has_ghostcore_access()));

drop policy if exists "Users can read own linked accounts" on public.linked_accounts;
create policy "Users can read own linked accounts" on public.linked_accounts
  for select to authenticated
  using ((select auth.uid()) = user_id and (select public.has_ghostcore_access()));

drop policy if exists "Users can add own linked accounts" on public.linked_accounts;
create policy "Users can add own linked accounts" on public.linked_accounts
  for insert to authenticated
  with check ((select auth.uid()) = user_id and (select public.has_ghostcore_access()));

drop policy if exists "Users can remove own linked accounts" on public.linked_accounts;
create policy "Users can remove own linked accounts" on public.linked_accounts
  for delete to authenticated
  using ((select auth.uid()) = user_id and (select public.has_ghostcore_access()));

drop policy if exists "Users can read own settings" on public.user_settings;
create policy "Users can read own settings" on public.user_settings
  for select to authenticated
  using ((select auth.uid()) = user_id and (select public.has_ghostcore_access()));

drop policy if exists "Users can create own settings" on public.user_settings;
create policy "Users can create own settings" on public.user_settings
  for insert to authenticated
  with check ((select auth.uid()) = user_id and (select public.has_ghostcore_access()));

drop policy if exists "Users can update own settings" on public.user_settings;
create policy "Users can update own settings" on public.user_settings
  for update to authenticated
  using ((select auth.uid()) = user_id and (select public.has_ghostcore_access()))
  with check ((select auth.uid()) = user_id and (select public.has_ghostcore_access()));
