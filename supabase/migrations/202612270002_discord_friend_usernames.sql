alter table public.profiles
  drop constraint if exists profiles_ghostcore_username_format;

alter table public.profiles
  add constraint profiles_ghostcore_username_discord_format
  check (
    ghostcore_username is null
    or (
      ghostcore_username ~ '^[A-Za-z0-9_][A-Za-z0-9_.]{0,30}[A-Za-z0-9_]$'
      and pg_catalog.strpos(ghostcore_username, '..') = 0
    )
  );

create or replace function public.ghostcore_sync_discord_username()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_identity_data jsonb;
  v_username text;
begin
  if (select auth.uid()) is null then
    return new;
  end if;

  select identity_record.identity_data
  into v_identity_data
  from auth.identities as identity_record
  where identity_record.user_id = (select auth.uid())
    and identity_record.provider = 'discord'
  limit 1;

  v_username := pg_catalog.lower(coalesce(
    v_identity_data ->> 'user_name',
    v_identity_data ->> 'username'
  ));
  if v_username is null
     or v_username !~ '^[a-z0-9_][a-z0-9_.]{0,30}[a-z0-9_]$'
     or pg_catalog.strpos(v_username, '..') > 0 then
    raise exception 'Ein gültiger Discord-Benutzername wird benötigt.';
  end if;

  new.ghostcore_username := v_username;
  return new;
end;
$$;

revoke all on function public.ghostcore_sync_discord_username() from public, anon, authenticated;

drop trigger if exists ghostcore_sync_discord_username on public.profiles;
create trigger ghostcore_sync_discord_username
before insert or update on public.profiles
for each row execute function public.ghostcore_sync_discord_username();

create or replace function public.social_update_profile(p_username text, p_display_name text)
returns table (username text, display_name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_display_name text := pg_catalog.btrim(p_display_name);
begin
  if (select auth.uid()) is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  if v_display_name is null
     or pg_catalog.char_length(v_display_name) < 1
     or pg_catalog.char_length(v_display_name) > 48 then
    raise exception 'Der Anzeigename muss zwischen 1 und 48 Zeichen lang sein.';
  end if;

  update public.profiles as profile
  set display_name = v_display_name,
      updated_at = pg_catalog.now()
  where profile.id = (select auth.uid());

  return query
  select profile.ghostcore_username, profile.display_name
  from public.profiles as profile
  where profile.id = (select auth.uid());
end;
$$;

notify pgrst, 'reload schema';
