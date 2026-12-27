create or replace function public.social_list_conversations()
returns table (
  conversation_id uuid,
  username text,
  display_name text,
  avatar_url text,
  last_message text,
  last_message_at timestamptz,
  unread_count bigint,
  last_message_read boolean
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
  select conversation.id,
         peer.ghostcore_username,
         coalesce(peer.display_name, peer.ghostcore_username),
         peer.avatar_url,
         latest.body,
         latest.created_at,
         (
           select pg_catalog.count(*)
           from public.ghostcore_messages as unread
           where unread.conversation_id = conversation.id
             and unread.sender_id <> v_actor
             and unread.created_at > coalesce(
               (
                 select read_state.last_read_at
                 from public.ghostcore_read_state as read_state
                 where read_state.conversation_id = conversation.id
                   and read_state.user_id = v_actor
               ),
               '-infinity'::timestamptz
             )
         ),
         coalesce(
           latest.sender_id = v_actor
           and peer.read_receipts_enabled
           and exists (
             select 1
             from public.ghostcore_read_state as peer_read
             where peer_read.conversation_id = conversation.id
               and peer_read.user_id = peer.id
               and peer_read.last_read_at >= latest.created_at
           ),
           false
         )
  from public.ghostcore_conversations as conversation
  join public.profiles as peer
    on peer.id = case
      when conversation.user_low = v_actor then conversation.user_high
      else conversation.user_low
    end
  left join lateral (
    select message.body, message.created_at, message.sender_id
    from public.ghostcore_messages as message
    where message.conversation_id = conversation.id
    order by message.created_at desc
    limit 1
  ) as latest on true
  where v_actor in (conversation.user_low, conversation.user_high)
    and public.ghostcore_can_access_conversation(conversation.id)
  order by latest.created_at desc nulls last;
end;
$$;

revoke all on function public.social_list_conversations() from public, anon;
grant execute on function public.social_list_conversations() to authenticated;

notify pgrst, 'reload schema';
