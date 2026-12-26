create or replace function public.social_get_profile()
returns table (
  username text,
  display_name text,
  avatar_url text,
  presence_hidden boolean,
  share_game_activity boolean,
  read_receipts_enabled boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;

  return query
  select profile.ghostcore_username, profile.display_name, profile.avatar_url,
         profile.presence_hidden, profile.share_game_activity, profile.read_receipts_enabled
  from public.profiles as profile
  where profile.id = (select auth.uid());
end;
$$;

revoke all on function public.social_get_profile() from public, anon;
grant execute on function public.social_get_profile() to authenticated;

notify pgrst, 'reload schema';
