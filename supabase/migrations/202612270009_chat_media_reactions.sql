-- Expand chat reactions and the image upload size limit.
-- Expand the supported reactions without changing existing reactions.
alter table public.ghostcore_reactions
  drop constraint if exists ghostcore_reactions_emoji_check;
alter table public.ghostcore_reactions
  add constraint ghostcore_reactions_emoji_check check (emoji in (
    '😀','😃','😄','😁','😂','🤣','🙂','😉','😊','😍','🥰','😘','😎','🤔','😮','😅','😢','😭','😴','😡','🥺','🤩','😜','🙃','👍','👎','👏','🙌','👋','👌','✌️','🤝','🙏','💪','🫡','🤞','❤️','💜','💙','💚','🧡','🩷','🤍','🖤','💔','💕','💖','💯','🔥','🎮','🏆','🎯','⚡','🚀','✨','⭐','💀','🎉','🥳','🎧','😆','😇','😋','😏','😐','😬','🙄','😱','😤','😨','🤯','🫠','🫶','✊','👊','🤙','💛','🤎','💗','💞','✅','❌','❓','👀','🍀','🌟','🎊','🎵','🍕','☕','🐱','🐶','🤖','💡','🫂','🥹','🗿'
  ));

create or replace function public.social_toggle_reaction(p_message_id uuid, p_emoji text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_added boolean;
begin
  if (select auth.uid()) is null or not public.ghostcore_can_access_message(p_message_id) then
    raise exception 'Die Nachricht ist nicht verfügbar.';
  end if;
  if p_emoji is null or p_emoji not in (
    '😀','😃','😄','😁','😂','🤣','🙂','😉','😊','😍','🥰','😘','😎','🤔','😮','😅','😢','😭','😴','😡','🥺','🤩','😜','🙃','👍','👎','👏','🙌','👋','👌','✌️','🤝','🙏','💪','🫡','🤞','❤️','💜','💙','💚','🧡','🩷','🤍','🖤','💔','💕','💖','💯','🔥','🎮','🏆','🎯','⚡','🚀','✨','⭐','💀','🎉','🥳','🎧','😆','😇','😋','😏','😐','😬','🙄','😱','😤','😨','🤯','🫠','🫶','✊','👊','🤙','💛','🤎','💗','💞','✅','❌','❓','👀','🍀','🌟','🎊','🎵','🍕','☕','🐱','🐶','🤖','💡','🫂','🥹','🗿'
  ) then
    raise exception 'Diese Emoji-Reaktion wird nicht unterstützt.';
  end if;

  delete from public.ghostcore_reactions
  where message_id = p_message_id and user_id = (select auth.uid()) and emoji = p_emoji;
  if found then return false; end if;
  insert into public.ghostcore_reactions (message_id, conversation_id, user_id, emoji)
  select message.id, message.conversation_id, (select auth.uid()), p_emoji
  from public.ghostcore_messages as message
  where message.id = p_message_id;
  v_added := true;
  return v_added;
end;
$$;

notify pgrst, 'reload schema';

update storage.buckets set file_size_limit = 52428800 where id = 'ghostcore-chat-images';
