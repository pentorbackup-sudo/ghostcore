-- Search the visible Discord display name as well as the existing username.
create or replace function public.social_search_users(p_query text)
returns table (username text, display_name text, avatar_url text, relationship text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query text := pg_catalog.lower(pg_catalog.btrim(p_query));
begin
  if (select auth.uid()) is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  if v_query is null or pg_catalog.char_length(v_query) < 2 or pg_catalog.char_length(v_query) > 48 then
    return;
  end if;

  return query
  select profile.ghostcore_username,
         coalesce(nullif(pg_catalog.btrim(profile.display_name), ''), profile.ghostcore_username),
         profile.avatar_url,
         case
           when friendship.status = 'accepted' then 'friend'
           when friendship.status = 'pending' and friendship.request_to = (select auth.uid()) then 'incoming'
           when friendship.status = 'pending' then 'outgoing'
           else 'none'
         end::text
  from public.profiles as profile
  left join public.ghostcore_friendships as friendship
    on friendship.user_low = least(profile.id, (select auth.uid()))
   and friendship.user_high = greatest(profile.id, (select auth.uid()))
  where profile.id <> (select auth.uid())
    and profile.ghostcore_username is not null
    and (
      pg_catalog.strpos(pg_catalog.lower(coalesce(profile.display_name, '')), v_query) > 0
      or pg_catalog.strpos(pg_catalog.lower(profile.ghostcore_username), v_query) > 0
    )
    and public.ghostcore_is_authorized_user(profile.id)
    and not public.ghostcore_pair_is_blocked(profile.id, (select auth.uid()))
  order by
    (pg_catalog.lower(pg_catalog.btrim(coalesce(profile.display_name, ''))) = v_query) desc,
    pg_catalog.lower(coalesce(profile.display_name, profile.ghostcore_username)),
    pg_catalog.lower(profile.ghostcore_username)
  limit 20;
end;
$$;

notify pgrst, 'reload schema';
