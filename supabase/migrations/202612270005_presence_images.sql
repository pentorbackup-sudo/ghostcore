-- User-selected social presence and private chat image attachments.

alter table public.profiles
  add column if not exists presence_status text not null default 'online';

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_presence_status_allowed'
  ) then
    alter table public.profiles
      add constraint profiles_presence_status_allowed
      check (presence_status in ('online', 'offline', 'dnd'));
  end if;
end;
$$;

alter table public.ghostcore_messages
  add column if not exists attachment_path text,
  add column if not exists attachment_name text,
  add column if not exists attachment_mime text;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.ghostcore_messages'::regclass
      and conname = 'ghostcore_messages_image_attachment_valid'
  ) then
    alter table public.ghostcore_messages
      add constraint ghostcore_messages_image_attachment_valid
      check (
        (attachment_path is null and attachment_name is null and attachment_mime is null)
        or (
          attachment_path is not null
          and attachment_name is not null
          and char_length(attachment_name) between 1 and 128
          and attachment_mime in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')
        )
      );
  end if;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ghostcore-chat-images',
  'ghostcore-chat-images',
  false,
  5242880,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']::text[]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Ghost Core friends can read chat images" on storage.objects;
create policy "Ghost Core friends can read chat images" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'ghostcore-chat-images'
    and pg_catalog.array_length(storage.foldername(name), 1) = 2
    and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    and public.ghostcore_can_access_conversation(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "Ghost Core members can upload their chat images" on storage.objects;
create policy "Ghost Core members can upload their chat images" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'ghostcore-chat-images'
    and pg_catalog.array_length(storage.foldername(name), 1) = 2
    and (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and public.ghostcore_can_access_conversation(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "Ghost Core members can remove unreferenced chat images" on storage.objects;
create policy "Ghost Core members can remove unreferenced chat images" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'ghostcore-chat-images'
    and pg_catalog.array_length(storage.foldername(name), 1) = 2
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and not exists (
      select 1 from public.ghostcore_messages as message
      where message.attachment_path = storage.objects.name
    )
  );

drop function if exists public.social_get_profile();
create function public.social_get_profile()
returns table (
  username text,
  display_name text,
  avatar_url text,
  presence_hidden boolean,
  share_game_activity boolean,
  read_receipts_enabled boolean,
  presence_status text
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
         profile.presence_hidden, profile.share_game_activity, profile.read_receipts_enabled,
         profile.presence_status
  from public.profiles as profile
  where profile.id = (select auth.uid());
end;
$$;

create or replace function public.social_update_presence_status(p_status text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  if p_status is null or p_status not in ('online', 'offline', 'dnd') then
    raise exception 'Ungültiger Präsenzstatus.';
  end if;

  update public.profiles as profile
  set presence_status = p_status,
      presence_hidden = case when p_status = 'offline' then profile.presence_hidden else false end,
      updated_at = pg_catalog.now()
  where profile.id = (select auth.uid());

  if p_status = 'offline' then
    delete from public.ghostcore_presence where user_id = (select auth.uid());
  end if;
  return p_status;
end;
$$;

drop function if exists public.social_list_friend_presence();
create function public.social_list_friend_presence()
returns table (
  username text,
  display_name text,
  online boolean,
  game_name text,
  status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  return query
  select profile.ghostcore_username,
         coalesce(profile.display_name, profile.ghostcore_username),
         presence.user_id is not null,
         case
           when presence.user_id is not null and profile.share_game_activity
           then presence.game_name
           else null
         end,
         case
           when presence.user_id is null then 'offline'
           else profile.presence_status
         end
  from public.ghostcore_friendships as friendship
  join public.profiles as profile
    on profile.id = case when friendship.user_low = v_actor
      then friendship.user_high else friendship.user_low end
  left join public.ghostcore_presence as presence
    on presence.user_id = profile.id
   and profile.presence_hidden = false
   and profile.presence_status <> 'offline'
   and presence.last_seen_at > pg_catalog.now() - interval '90 seconds'
  where v_actor in (friendship.user_low, friendship.user_high)
    and friendship.status = 'accepted'
    and profile.presence_hidden = false
    and public.ghostcore_pair_are_friends(v_actor, profile.id)
  order by pg_catalog.lower(profile.ghostcore_username);
end;
$$;

create or replace function public.social_heartbeat(p_game_name text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_hide boolean;
  v_share_game boolean;
  v_status text;
  v_game_name text := nullif(pg_catalog.btrim(p_game_name), '');
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  select profile.presence_hidden, profile.share_game_activity, profile.presence_status
    into v_hide, v_share_game, v_status
  from public.profiles as profile where profile.id = v_actor;

  if v_hide or v_status = 'offline' then
    delete from public.ghostcore_presence where user_id = v_actor;
    return false;
  end if;
  if not v_share_game or v_game_name is null or pg_catalog.char_length(v_game_name) > 80 then
    v_game_name := null;
  end if;

  insert into public.ghostcore_presence (user_id, last_seen_at, game_name)
  values (v_actor, pg_catalog.now(), v_game_name)
  on conflict (user_id) do update
    set last_seen_at = excluded.last_seen_at,
        game_name = excluded.game_name;
  return true;
end;
$$;

drop function if exists public.social_list_messages(uuid);
create function public.social_list_messages(p_conversation_id uuid)
returns table (
  message_id uuid,
  sender_name text,
  is_mine boolean,
  body text,
  created_at timestamptz,
  reactions jsonb,
  read_by_friend boolean,
  attachment_path text,
  attachment_name text,
  attachment_mime text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null or not public.ghostcore_can_access_conversation(p_conversation_id) then
    raise exception 'Der Chat ist nicht verfügbar.';
  end if;
  return query
  select message.id,
         coalesce(sender.display_name, sender.ghostcore_username, 'Ghost-Core-Mitglied'),
         message.sender_id = v_actor,
         message.body,
         message.created_at,
         coalesce((
           select pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'emoji', grouped.emoji,
               'count', grouped.reaction_count,
               'mine', grouped.mine
             ) order by grouped.emoji
           )
           from (
             select reaction.emoji,
                    pg_catalog.count(*)::integer as reaction_count,
                    pg_catalog.bool_or(reaction.user_id = v_actor) as mine
             from public.ghostcore_reactions as reaction
             where reaction.message_id = message.id
             group by reaction.emoji
           ) as grouped
         ), '[]'::jsonb),
         coalesce(
           message.sender_id = v_actor
           and receiver.read_receipts_enabled
           and exists (
             select 1 from public.ghostcore_read_state as read_state
             where read_state.conversation_id = p_conversation_id
               and read_state.user_id = receiver.id
               and read_state.last_read_at >= message.created_at
           ),
           false
         ),
         message.attachment_path,
         message.attachment_name,
         message.attachment_mime
  from public.ghostcore_messages as message
  join public.profiles as sender on sender.id = message.sender_id
  join public.ghostcore_conversations as conversation on conversation.id = message.conversation_id
  join public.profiles as receiver
    on receiver.id = case when conversation.user_low = v_actor
      then conversation.user_high else conversation.user_low end
  where message.conversation_id = p_conversation_id
  order by message.created_at desc
  limit 100;
end;
$$;

create or replace function public.social_send_image_message(
  p_conversation_id uuid,
  p_attachment_path text,
  p_attachment_name text,
  p_attachment_mime text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_message_id uuid;
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  if not public.ghostcore_can_access_conversation(p_conversation_id) then
    raise exception 'Der Chat ist nicht verfügbar.';
  end if;
  if p_attachment_path !~ (
       '^' || p_conversation_id::text || '/' || v_actor::text ||
       '/[0-9a-f-]{36}\.(png|jpg|webp|gif)$'
     )
     or p_attachment_mime not in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')
     or p_attachment_name is null
     or pg_catalog.char_length(p_attachment_name) not between 1 and 128 then
    raise exception 'Ungültiger Bildanhang.';
  end if;
  if not exists (
    select 1 from storage.objects as object
    where object.bucket_id = 'ghostcore-chat-images'
      and object.name = p_attachment_path
  ) then
    raise exception 'Der Bildanhang wurde nicht hochgeladen.';
  end if;

  insert into public.ghostcore_messages (
    conversation_id, sender_id, body, attachment_path, attachment_name, attachment_mime
  )
  values (
    p_conversation_id, v_actor, 'Bild angehängt: ' || p_attachment_name,
    p_attachment_path, p_attachment_name, p_attachment_mime
  )
  returning id into v_message_id;
  return v_message_id;
end;
$$;

revoke all on function public.social_update_presence_status(text) from public, anon;
revoke all on function public.social_get_profile() from public, anon;
revoke all on function public.social_list_friend_presence() from public, anon;
revoke all on function public.social_list_messages(uuid) from public, anon;
revoke all on function public.social_send_image_message(uuid, text, text, text) from public, anon;
grant execute on function public.social_update_presence_status(text) to authenticated;
grant execute on function public.social_get_profile() to authenticated;
grant execute on function public.social_list_friend_presence() to authenticated;
grant execute on function public.social_list_messages(uuid) to authenticated;
grant execute on function public.social_send_image_message(uuid, text, text, text) to authenticated;

notify pgrst, 'reload schema';
