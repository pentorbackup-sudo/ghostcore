create or replace function public.social_cancel_friend_request(p_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  if p_request_id is null then
    raise exception 'Ungültige Freundschaftsanfrage.';
  end if;

  delete from public.ghostcore_friendships
  where id = p_request_id
    and requested_by = v_actor
    and request_to <> v_actor
    and status = 'pending';

  if not found then
    raise exception 'Diese ausgehende Anfrage ist nicht mehr verfügbar.';
  end if;
  return true;
end;
$$;

revoke all on function public.social_cancel_friend_request(uuid) from public, anon;
grant execute on function public.social_cancel_friend_request(uuid) to authenticated;

create or replace function public.social_send_friend_request(p_username text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_target uuid;
  v_request_id uuid;
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;

  select profile.id into v_target
  from public.profiles as profile
  where pg_catalog.lower(profile.ghostcore_username) =
        pg_catalog.lower(pg_catalog.btrim(p_username))
    and profile.id <> v_actor
    and public.ghostcore_is_authorized_user(profile.id);

  if v_target is null then
    raise exception 'Kein freigeschaltetes Konto mit diesem Benutzernamen gefunden.';
  end if;
  if public.ghostcore_pair_is_blocked(v_actor, v_target) then
    raise exception 'Diese Freundschaftsanfrage ist nicht verfügbar.';
  end if;

  insert into public.ghostcore_friendships as existing_friendship
    (user_low, user_high, requested_by, request_to, status)
  values
    (least(v_actor, v_target), greatest(v_actor, v_target),
     v_actor, v_target, 'pending')
  on conflict (user_low, user_high) do update
    set requested_by = excluded.requested_by,
        request_to = excluded.request_to,
        status = 'pending',
        created_at = pg_catalog.now(),
        responded_at = null
  where existing_friendship.status = 'declined'
  returning id into v_request_id;

  if v_request_id is null then
    raise exception 'Für dieses Konto besteht bereits eine Anfrage oder Freundschaft.';
  end if;
  return v_request_id;
end;
$$;

revoke all on function public.social_send_friend_request(text) from public, anon;
grant execute on function public.social_send_friend_request(text) to authenticated;

notify pgrst, 'reload schema';
