-- Ghost Core social features. All relationships use Supabase auth user IDs.

alter table public.profiles
  add column if not exists ghostcore_username text,
  add column if not exists presence_hidden boolean not null default false,
  add column if not exists share_game_activity boolean not null default false,
  add column if not exists read_receipts_enabled boolean not null default true;

create unique index if not exists profiles_ghostcore_username_lower_uidx
  on public.profiles (lower(ghostcore_username))
  where ghostcore_username is not null;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_ghostcore_username_format'
  ) then
    alter table public.profiles
      add constraint profiles_ghostcore_username_format
      check (
        ghostcore_username is null
        or ghostcore_username ~ '^[A-Za-z0-9_]{3,20}$'
      );
  end if;
end;
$$;

create table if not exists public.ghostcore_friendships (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null references public.profiles (id) on delete cascade,
  user_high uuid not null references public.profiles (id) on delete cascade,
  requested_by uuid not null references public.profiles (id) on delete cascade,
  request_to uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint ghostcore_friendships_pair_order check (user_low < user_high),
  constraint ghostcore_friendships_request_participants
    check (
      requested_by in (user_low, user_high)
      and request_to in (user_low, user_high)
      and requested_by <> request_to
    ),
  constraint ghostcore_friendships_pair_unique unique (user_low, user_high)
);

create table if not exists public.ghostcore_conversations (
  id uuid primary key default gen_random_uuid(),
  user_low uuid not null references public.profiles (id) on delete cascade,
  user_high uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint ghostcore_conversations_pair_order check (user_low < user_high),
  constraint ghostcore_conversations_pair_unique unique (user_low, user_high)
);

create table if not exists public.ghostcore_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ghostcore_conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  constraint ghostcore_messages_id_conversation_unique unique (id, conversation_id),
  constraint ghostcore_messages_body_length
    check (char_length(btrim(body)) between 1 and 2000)
);

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.ghostcore_messages'::regclass
      and conname = 'ghostcore_messages_id_conversation_unique'
  ) then
    alter table public.ghostcore_messages
      add constraint ghostcore_messages_id_conversation_unique unique (id, conversation_id);
  end if;
end;
$$;

create table if not exists public.ghostcore_reactions (
  message_id uuid not null,
  conversation_id uuid not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null
    check (emoji in ('❤️', '😂', '🔥', '👍', '😮', '😢', '🎮')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji),
  constraint ghostcore_reactions_message_conversation_fk
    foreign key (message_id, conversation_id)
    references public.ghostcore_messages (id, conversation_id) on delete cascade
);

create table if not exists public.ghostcore_read_state (
  conversation_id uuid not null references public.ghostcore_conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists public.ghostcore_blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint ghostcore_blocks_not_self check (blocker_id <> blocked_id)
);

create table if not exists public.ghostcore_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  reported_id uuid not null references public.profiles (id) on delete cascade,
  category text not null
    check (category in ('spam', 'harassment', 'inappropriate', 'other')),
  details text not null default '',
  created_at timestamptz not null default now(),
  constraint ghostcore_reports_not_self check (reporter_id <> reported_id),
  constraint ghostcore_reports_details_length check (char_length(details) <= 1000)
);

create table if not exists public.ghostcore_presence (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  game_name text,
  constraint ghostcore_presence_game_name_length
    check (game_name is null or char_length(game_name) between 1 and 80)
);

create index if not exists ghostcore_friendships_user_low_idx
  on public.ghostcore_friendships (user_low, status);
create index if not exists ghostcore_friendships_user_high_idx
  on public.ghostcore_friendships (user_high, status);
create index if not exists ghostcore_messages_conversation_created_idx
  on public.ghostcore_messages (conversation_id, created_at desc);
create index if not exists ghostcore_reactions_message_idx
  on public.ghostcore_reactions (message_id);
create index if not exists ghostcore_reactions_conversation_idx
  on public.ghostcore_reactions (conversation_id);
create index if not exists ghostcore_presence_last_seen_idx
  on public.ghostcore_presence (last_seen_at desc);

alter table public.ghostcore_friendships enable row level security;
alter table public.ghostcore_conversations enable row level security;
alter table public.ghostcore_messages enable row level security;
alter table public.ghostcore_reactions enable row level security;
alter table public.ghostcore_read_state enable row level security;
alter table public.ghostcore_blocks enable row level security;
alter table public.ghostcore_reports enable row level security;
alter table public.ghostcore_presence enable row level security;

revoke all on table
  public.ghostcore_friendships,
  public.ghostcore_conversations,
  public.ghostcore_messages,
  public.ghostcore_reactions,
  public.ghostcore_read_state,
  public.ghostcore_blocks,
  public.ghostcore_reports,
  public.ghostcore_presence
from public, anon, authenticated;

grant select on table
  public.ghostcore_friendships,
  public.ghostcore_conversations,
  public.ghostcore_messages,
  public.ghostcore_reactions,
  public.ghostcore_presence
to authenticated;

create or replace function public.ghostcore_is_authorized_user(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.identities as identity_record
    join public.access_grants as grant_record
      on grant_record.discord_user_id = identity_record.provider_id
    where identity_record.user_id = p_user_id
      and identity_record.provider = 'discord'
  );
$$;

create or replace function public.ghostcore_pair_is_blocked(p_user_a uuid, p_user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.ghostcore_blocks as block_record
    where (block_record.blocker_id = p_user_a and block_record.blocked_id = p_user_b)
       or (block_record.blocker_id = p_user_b and block_record.blocked_id = p_user_a)
  );
$$;

create or replace function public.ghostcore_pair_are_friends(p_user_a uuid, p_user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_a is not null
    and p_user_b is not null
    and p_user_a <> p_user_b
    and public.ghostcore_is_authorized_user(p_user_a)
    and public.ghostcore_is_authorized_user(p_user_b)
    and not public.ghostcore_pair_is_blocked(p_user_a, p_user_b)
    and exists (
      select 1
      from public.ghostcore_friendships as friendship
      where friendship.user_low = least(p_user_a, p_user_b)
        and friendship.user_high = greatest(p_user_a, p_user_b)
        and friendship.status = 'accepted'
    );
$$;

create or replace function public.ghostcore_can_read_friendship(p_friendship_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.ghostcore_friendships as friendship
    where friendship.id = p_friendship_id
      and (select auth.uid()) in (friendship.user_low, friendship.user_high)
      and public.has_ghostcore_access()
      and public.ghostcore_is_authorized_user(friendship.user_low)
      and public.ghostcore_is_authorized_user(friendship.user_high)
      and not public.ghostcore_pair_is_blocked(friendship.user_low, friendship.user_high)
  );
$$;

create or replace function public.ghostcore_can_access_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.ghostcore_conversations as conversation
    where conversation.id = p_conversation_id
      and (select auth.uid()) in (conversation.user_low, conversation.user_high)
      and public.has_ghostcore_access()
      and public.ghostcore_pair_are_friends(conversation.user_low, conversation.user_high)
  );
$$;

create or replace function public.ghostcore_can_access_message(p_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.ghostcore_messages as message
    where message.id = p_message_id
      and public.ghostcore_can_access_conversation(message.conversation_id)
  );
$$;

create or replace function public.ghostcore_can_view_presence(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
    and p_user_id <> (select auth.uid())
    and public.has_ghostcore_access()
    and public.ghostcore_pair_are_friends((select auth.uid()), p_user_id)
    and exists (
      select 1 from public.profiles as profile
      where profile.id = p_user_id and profile.presence_hidden = false
    )
    and exists (
      select 1 from public.ghostcore_presence as presence
      where presence.user_id = p_user_id
        and presence.last_seen_at > pg_catalog.now() - interval '90 seconds'
    );
$$;

drop policy if exists "Ghost Core participants can read friendships" on public.ghostcore_friendships;
create policy "Ghost Core participants can read friendships" on public.ghostcore_friendships
  for select to authenticated
  using (public.ghostcore_can_read_friendship(id));

drop policy if exists "Ghost Core members can read conversations" on public.ghostcore_conversations;
create policy "Ghost Core members can read conversations" on public.ghostcore_conversations
  for select to authenticated
  using (public.ghostcore_can_access_conversation(id));

drop policy if exists "Ghost Core members can read messages" on public.ghostcore_messages;
create policy "Ghost Core members can read messages" on public.ghostcore_messages
  for select to authenticated
  using (public.ghostcore_can_access_conversation(conversation_id));

drop policy if exists "Ghost Core members can read reactions" on public.ghostcore_reactions;
create policy "Ghost Core members can read reactions" on public.ghostcore_reactions
  for select to authenticated
  using (public.ghostcore_can_access_conversation(conversation_id));

drop policy if exists "Ghost Core friends can read fresh presence" on public.ghostcore_presence;
create policy "Ghost Core friends can read fresh presence" on public.ghostcore_presence
  for select to authenticated
  using (public.ghostcore_can_view_presence(user_id));

revoke all on function public.ghostcore_is_authorized_user(uuid) from public, anon, authenticated;
revoke all on function public.ghostcore_pair_is_blocked(uuid, uuid) from public, anon, authenticated;
revoke all on function public.ghostcore_pair_are_friends(uuid, uuid) from public, anon, authenticated;
revoke all on function public.ghostcore_can_read_friendship(uuid) from public, anon;
revoke all on function public.ghostcore_can_access_conversation(uuid) from public, anon;
revoke all on function public.ghostcore_can_access_message(uuid) from public, anon;
revoke all on function public.ghostcore_can_view_presence(uuid) from public, anon;
grant execute on function public.ghostcore_can_read_friendship(uuid) to authenticated;
grant execute on function public.ghostcore_can_access_conversation(uuid) to authenticated;
grant execute on function public.ghostcore_can_access_message(uuid) to authenticated;
grant execute on function public.ghostcore_can_view_presence(uuid) to authenticated;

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

create or replace function public.social_update_profile(p_username text, p_display_name text)
returns table (username text, display_name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := pg_catalog.lower(pg_catalog.btrim(p_username));
  v_display_name text := pg_catalog.btrim(p_display_name);
begin
  if (select auth.uid()) is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  if v_username is null or v_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Der Ghost-Core-Benutzername muss 3 bis 20 Zeichen lang sein und darf nur Buchstaben, Zahlen und Unterstriche enthalten.';
  end if;
  if v_display_name is null
     or pg_catalog.char_length(v_display_name) < 1
     or pg_catalog.char_length(v_display_name) > 48 then
    raise exception 'Der Anzeigename muss zwischen 1 und 48 Zeichen lang sein.';
  end if;

  update public.profiles as profile
  set ghostcore_username = v_username,
      display_name = v_display_name,
      updated_at = pg_catalog.now()
  where profile.id = (select auth.uid());

  return query select profile.ghostcore_username, profile.display_name
  from public.profiles as profile
  where profile.id = (select auth.uid());
exception
  when unique_violation then
    raise exception 'Dieser Ghost-Core-Benutzername ist bereits vergeben.';
end;
$$;

create or replace function public.social_update_privacy(
  p_presence_hidden boolean,
  p_share_game_activity boolean,
  p_read_receipts_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  if p_presence_hidden is null or p_share_game_activity is null or p_read_receipts_enabled is null then
    raise exception 'Privacy settings must be explicit.';
  end if;

  update public.profiles as profile
  set presence_hidden = p_presence_hidden,
      share_game_activity = p_share_game_activity,
      read_receipts_enabled = p_read_receipts_enabled,
      updated_at = pg_catalog.now()
  where profile.id = (select auth.uid());

  if p_presence_hidden then
    delete from public.ghostcore_presence where user_id = (select auth.uid());
  elsif not p_share_game_activity then
    update public.ghostcore_presence set game_name = null
    where user_id = (select auth.uid());
  end if;
  return true;
end;
$$;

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
  if pg_catalog.char_length(v_query) < 2 or pg_catalog.char_length(v_query) > 32 then
    return;
  end if;

  return query
  select profile.ghostcore_username,
         coalesce(profile.display_name, profile.ghostcore_username),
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
    and pg_catalog.strpos(pg_catalog.lower(profile.ghostcore_username), v_query) > 0
    and public.ghostcore_is_authorized_user(profile.id)
    and not public.ghostcore_pair_is_blocked(profile.id, (select auth.uid()))
  order by pg_catalog.lower(profile.ghostcore_username)
  limit 20;
end;
$$;

create or replace function public.social_list_connections()
returns table (
  request_id uuid,
  username text,
  display_name text,
  avatar_url text,
  relationship text,
  created_at timestamptz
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
  select friendship.id, profile.ghostcore_username,
         coalesce(profile.display_name, profile.ghostcore_username),
         profile.avatar_url,
         case
           when friendship.status = 'accepted' then 'friend'
           when friendship.request_to = (select auth.uid()) then 'incoming'
           else 'outgoing'
         end::text,
         friendship.created_at
  from public.ghostcore_friendships as friendship
  join public.profiles as profile
    on profile.id = case when friendship.user_low = (select auth.uid())
      then friendship.user_high else friendship.user_low end
  where (select auth.uid()) in (friendship.user_low, friendship.user_high)
    and friendship.status in ('pending', 'accepted')
    and public.ghostcore_is_authorized_user(profile.id)
    and not public.ghostcore_pair_is_blocked(profile.id, (select auth.uid()))
  order by case when friendship.status = 'accepted' then 0 else 1 end,
           friendship.created_at desc;
end;
$$;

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
  where pg_catalog.lower(profile.ghostcore_username) = pg_catalog.lower(pg_catalog.btrim(p_username))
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
    (least(v_actor, v_target), greatest(v_actor, v_target), v_actor, v_target, 'pending')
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

create or replace function public.social_respond_friend_request(p_request_id uuid, p_accept boolean)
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
  if p_accept is null then raise exception 'Eine Antwort ist erforderlich.'; end if;

  update public.ghostcore_friendships
  set status = case when p_accept then 'accepted' else 'declined' end,
      responded_at = pg_catalog.now()
  where id = p_request_id
    and request_to = v_actor
    and status = 'pending'
    and not public.ghostcore_pair_is_blocked(user_low, user_high);
  if not found then raise exception 'Diese eingehende Anfrage ist nicht mehr verfügbar.'; end if;
  return true;
end;
$$;

create or replace function public.social_remove_friend(p_username text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_target uuid;
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  select id into v_target from public.profiles
  where pg_catalog.lower(ghostcore_username) = pg_catalog.lower(pg_catalog.btrim(p_username));
  if v_target is null then return false; end if;
  delete from public.ghostcore_friendships
  where user_low = least(v_actor, v_target)
    and user_high = greatest(v_actor, v_target)
    and status = 'accepted';
  return found;
end;
$$;

create or replace function public.social_block_user(p_username text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_target uuid;
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  select id into v_target from public.profiles
  where pg_catalog.lower(ghostcore_username) = pg_catalog.lower(pg_catalog.btrim(p_username))
    and id <> v_actor
    and public.ghostcore_is_authorized_user(id);
  if v_target is null then raise exception 'Ghost-Core-Konto nicht gefunden.'; end if;

  insert into public.ghostcore_blocks (blocker_id, blocked_id)
  values (v_actor, v_target)
  on conflict do nothing;
  delete from public.ghostcore_friendships
  where user_low = least(v_actor, v_target) and user_high = greatest(v_actor, v_target);
  return true;
end;
$$;

create or replace function public.social_unblock_user(p_username text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_target uuid;
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  select id into v_target from public.profiles
  where pg_catalog.lower(ghostcore_username) = pg_catalog.lower(pg_catalog.btrim(p_username));
  if v_target is null then return false; end if;
  delete from public.ghostcore_blocks
  where blocker_id = v_actor and blocked_id = v_target;
  return found;
end;
$$;

create or replace function public.social_list_blocks()
returns table (username text, display_name text, created_at timestamptz)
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
  select profile.ghostcore_username, coalesce(profile.display_name, profile.ghostcore_username), block_record.created_at
  from public.ghostcore_blocks as block_record
  join public.profiles as profile on profile.id = block_record.blocked_id
  where block_record.blocker_id = (select auth.uid())
  order by block_record.created_at desc;
end;
$$;

create or replace function public.social_report_user(p_username text, p_category text, p_details text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_target uuid;
  v_details text := coalesce(p_details, '');
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  if p_category is null
     or p_category not in ('spam', 'harassment', 'inappropriate', 'other')
     or pg_catalog.char_length(v_details) > 1000 then
    raise exception 'Ungültige Meldung.';
  end if;
  select id into v_target from public.profiles
  where pg_catalog.lower(ghostcore_username) = pg_catalog.lower(pg_catalog.btrim(p_username))
    and id <> v_actor
    and public.ghostcore_is_authorized_user(id);
  if v_target is null then raise exception 'Ghost-Core-Konto nicht gefunden.'; end if;

  insert into public.ghostcore_reports (reporter_id, reported_id, category, details)
  values (v_actor, v_target, p_category, v_details);
  return true;
end;
$$;

create or replace function public.social_create_direct_conversation(p_username text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_target uuid;
  v_conversation_id uuid;
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  select id into v_target from public.profiles
  where pg_catalog.lower(ghostcore_username) = pg_catalog.lower(pg_catalog.btrim(p_username));
  if v_target is null or not public.ghostcore_pair_are_friends(v_actor, v_target) then
    raise exception 'Private Chats sind nur mit bestätigten Freunden möglich.';
  end if;

  insert into public.ghostcore_conversations (user_low, user_high)
  values (least(v_actor, v_target), greatest(v_actor, v_target))
  on conflict (user_low, user_high) do nothing;
  select id into v_conversation_id from public.ghostcore_conversations
  where user_low = least(v_actor, v_target) and user_high = greatest(v_actor, v_target);
  return v_conversation_id;
end;
$$;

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
         profile.ghostcore_username,
         coalesce(profile.display_name, profile.ghostcore_username),
         profile.avatar_url,
         latest.body,
         latest.created_at,
         (select count(*) from public.ghostcore_messages as unread
          where unread.conversation_id = conversation.id
            and unread.sender_id <> v_actor
            and unread.created_at > coalesce(
              (select read_state.last_read_at from public.ghostcore_read_state as read_state
               where read_state.conversation_id = conversation.id and read_state.user_id = v_actor),
              '-infinity'::timestamptz
            )),
         coalesce(
           latest.sender_id = v_actor
           and peer.read_receipts_enabled
           and exists (
             select 1 from public.ghostcore_read_state as peer_read
             where peer_read.conversation_id = conversation.id
               and peer_read.user_id = peer.id
               and peer_read.last_read_at >= latest.created_at
           ),
           false
         )
  from public.ghostcore_conversations as conversation
  join public.profiles as peer
    on peer.id = case when conversation.user_low = v_actor
      then conversation.user_high else conversation.user_low end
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

create or replace function public.social_send_message(p_conversation_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_body text := pg_catalog.btrim(p_body);
  v_message_id uuid;
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  if pg_catalog.char_length(v_body) < 1 or pg_catalog.char_length(v_body) > 2000 then
    raise exception 'Nachrichten müssen zwischen 1 und 2000 Zeichen lang sein.';
  end if;
  if not public.ghostcore_can_access_conversation(p_conversation_id) then
    raise exception 'Der Chat ist nicht verfügbar.';
  end if;

  insert into public.ghostcore_messages (conversation_id, sender_id, body)
  values (p_conversation_id, v_actor, v_body)
  returning id into v_message_id;
  return v_message_id;
end;
$$;

create or replace function public.social_mark_conversation_read(p_conversation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not public.ghostcore_can_access_conversation(p_conversation_id) then
    raise exception 'Der Chat ist nicht verfügbar.';
  end if;
  insert into public.ghostcore_read_state (conversation_id, user_id, last_read_at)
  values (p_conversation_id, (select auth.uid()), pg_catalog.now())
  on conflict (conversation_id, user_id)
  do update set last_read_at = excluded.last_read_at;
  return true;
end;
$$;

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
  if p_emoji not in ('❤️', '😂', '🔥', '👍', '😮', '😢', '🎮') then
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

create or replace function public.social_list_messages(p_conversation_id uuid)
returns table (
  message_id uuid,
  sender_name text,
  is_mine boolean,
  body text,
  created_at timestamptz,
  reactions jsonb,
  read_by_friend boolean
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
         )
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

create or replace function public.social_list_friend_presence()
returns table (
  username text,
  display_name text,
  online boolean,
  game_name text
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
         presence.user_id is not null
           and presence.last_seen_at > pg_catalog.now() - interval '90 seconds',
         case
           when presence.user_id is not null
             and presence.last_seen_at > pg_catalog.now() - interval '90 seconds'
             and profile.share_game_activity
           then presence.game_name
           else null
         end
  from public.ghostcore_friendships as friendship
  join public.profiles as profile
    on profile.id = case when friendship.user_low = v_actor
      then friendship.user_high else friendship.user_low end
  left join public.ghostcore_presence as presence
    on presence.user_id = profile.id
   and profile.presence_hidden = false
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
  v_game_name text := nullif(pg_catalog.btrim(p_game_name), '');
begin
  if v_actor is null or not public.has_ghostcore_access() then
    raise exception 'Ghost Core access is required.';
  end if;
  select profile.presence_hidden, profile.share_game_activity
    into v_hide, v_share_game
  from public.profiles as profile where profile.id = v_actor;

  if v_hide then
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

create or replace function public.social_stop_presence()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then return false; end if;
  if not public.has_ghostcore_access() then return false; end if;
  delete from public.ghostcore_presence where user_id = (select auth.uid());
  return true;
end;
$$;

revoke all on function public.social_get_profile() from public, anon;
revoke all on function public.social_update_profile(text, text) from public, anon;
revoke all on function public.social_update_privacy(boolean, boolean, boolean) from public, anon;
revoke all on function public.social_search_users(text) from public, anon;
revoke all on function public.social_list_connections() from public, anon;
revoke all on function public.social_send_friend_request(text) from public, anon;
revoke all on function public.social_respond_friend_request(uuid, boolean) from public, anon;
revoke all on function public.social_remove_friend(text) from public, anon;
revoke all on function public.social_block_user(text) from public, anon;
revoke all on function public.social_unblock_user(text) from public, anon;
revoke all on function public.social_list_blocks() from public, anon;
revoke all on function public.social_report_user(text, text, text) from public, anon;
revoke all on function public.social_create_direct_conversation(text) from public, anon;
revoke all on function public.social_list_conversations() from public, anon;
revoke all on function public.social_send_message(uuid, text) from public, anon;
revoke all on function public.social_mark_conversation_read(uuid) from public, anon;
revoke all on function public.social_toggle_reaction(uuid, text) from public, anon;
revoke all on function public.social_list_messages(uuid) from public, anon;
revoke all on function public.social_list_friend_presence() from public, anon;
revoke all on function public.social_heartbeat(text) from public, anon;
revoke all on function public.social_stop_presence() from public, anon;

grant execute on function public.social_get_profile() to authenticated;
grant execute on function public.social_update_profile(text, text) to authenticated;
grant execute on function public.social_update_privacy(boolean, boolean, boolean) to authenticated;
grant execute on function public.social_search_users(text) to authenticated;
grant execute on function public.social_list_connections() to authenticated;
grant execute on function public.social_send_friend_request(text) to authenticated;
grant execute on function public.social_respond_friend_request(uuid, boolean) to authenticated;
grant execute on function public.social_remove_friend(text) to authenticated;
grant execute on function public.social_block_user(text) to authenticated;
grant execute on function public.social_unblock_user(text) to authenticated;
grant execute on function public.social_list_blocks() to authenticated;
grant execute on function public.social_report_user(text, text, text) to authenticated;
grant execute on function public.social_create_direct_conversation(text) to authenticated;
grant execute on function public.social_list_conversations() to authenticated;
grant execute on function public.social_send_message(uuid, text) to authenticated;
grant execute on function public.social_mark_conversation_read(uuid) to authenticated;
grant execute on function public.social_toggle_reaction(uuid, text) to authenticated;
grant execute on function public.social_list_messages(uuid) to authenticated;
grant execute on function public.social_list_friend_presence() to authenticated;
grant execute on function public.social_heartbeat(text) to authenticated;
grant execute on function public.social_stop_presence() to authenticated;

do $$
declare
  table_name text;
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    foreach table_name in array array[
      'ghostcore_friendships',
      'ghostcore_messages',
      'ghostcore_reactions',
      'ghostcore_presence'
    ] loop
      if not exists (
        select 1 from pg_catalog.pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = table_name
      ) then
        execute pg_catalog.format(
          'alter publication supabase_realtime add table public.%I',
          table_name
        );
      end if;
    end loop;
  end if;
end;
$$;

notify pgrst, 'reload schema';
