-- Same Error: tables, access rules and the functions the app calls.
-- Anonymous visitors get the `authenticated` role, so every rule below applies to them.

create schema if not exists private;

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title text not null check (char_length(title) between 1 and 80),
  host_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.members (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  primary key (room_id, user_id)
);

-- One row per distinct error in a room. Everyone in the room can read it.
create table public.error_groups (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  headline text not null check (char_length(headline) between 1 and 300),
  fingerprint text not null generated always as (lower(headline)) stored,
  people integer not null default 0,
  fix text check (char_length(fix) <= 4000),
  created_at timestamptz not null default now(),
  unique (room_id, fingerprint)
);

-- One row per person per error: the full paste. Only its author can read it.
create table public.reports (
  group_id uuid not null references public.error_groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  raw text not null check (char_length(raw) <= 10000),
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index members_user_idx on public.members (user_id);
create index reports_user_idx on public.reports (user_id);

-- Grants decide which operations are possible at all. RLS decides which rows.
revoke all on public.rooms, public.members, public.error_groups, public.reports from anon, authenticated;
grant select on public.error_groups, public.reports to authenticated;
grant update (fix) on public.error_groups to authenticated;

alter table public.rooms enable row level security;
alter table public.members enable row level security;
alter table public.error_groups enable row level security;
alter table public.reports enable row level security;

-- These read tables the caller has no direct access to, so they run as their owner.
create function private.is_member(p_room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.members where room_id = p_room and user_id = (select auth.uid())
  );
$$;

create function private.is_host(p_room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.rooms where id = p_room and host_id = (select auth.uid())
  );
$$;

revoke all on function private.is_member(uuid), private.is_host(uuid) from public;
grant usage on schema private to authenticated;
grant execute on function private.is_member(uuid), private.is_host(uuid) to authenticated;

create policy "Members read the errors in their room" on public.error_groups
  for select to authenticated using (private.is_member(room_id));

create policy "Only the host writes the fix" on public.error_groups
  for update to authenticated using (private.is_host(room_id)) with check (private.is_host(room_id));

create policy "Only the author reads a full paste" on public.reports
  for select to authenticated using (user_id = (select auth.uid()));

-- rooms and members have no policies: the app reaches them only through the functions below.

create function public.create_room(p_title text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text;
  v_room uuid;
begin
  if v_user is null then raise exception 'Sign in first'; end if;
  loop
    -- gen_random_uuid() is cryptographically random, random() is not.
    select string_agg(substr(v_alphabet, 1 + get_byte(b.bytes, i) % 31, 1), '')
      into v_code
      from (select decode(replace(gen_random_uuid()::text, '-', ''), 'hex') as bytes) b,
           unnest(array[0, 1, 2, 3, 4, 5]) as i;
    insert into public.rooms (code, title, host_id) values (v_code, trim(p_title), v_user)
      on conflict (code) do nothing returning id into v_room;
    exit when v_room is not null;
  end loop;
  insert into public.members (room_id, user_id) values (v_room, v_user);
  return v_code;
end;
$$;

-- Knowing the code is what lets you in. Returns null when no room has it.
create function public.join_room(p_code text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_room public.rooms;
begin
  if v_user is null then raise exception 'Sign in first'; end if;
  select * into v_room from public.rooms where code = upper(trim(p_code));
  if not found then return null; end if;
  insert into public.members (room_id, user_id) values (v_room.id, v_user) on conflict do nothing;
  return json_build_object('id', v_room.id, 'code', v_room.code, 'title', v_room.title,
                           'is_host', v_room.host_id = v_user);
end;
$$;

-- Files a paste under its group. Counts people, not pastes.
create function public.submit_error(p_room uuid, p_headline text, p_raw text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_group uuid;
begin
  if not private.is_member(p_room) then raise exception 'Join the workshop first'; end if;
  -- The no-op update locks the row, so people arriving together are counted one by one.
  insert into public.error_groups (room_id, headline) values (p_room, trim(p_headline))
    on conflict (room_id, fingerprint) do update set people = error_groups.people
    returning id into v_group;
  insert into public.reports (group_id, user_id, raw) values (v_group, v_user, p_raw)
    on conflict (group_id, user_id) do update set raw = excluded.raw, created_at = now();
  update public.error_groups
    set people = (select count(*) from public.reports where group_id = v_group)
    where id = v_group;
  return v_group;
end;
$$;

revoke all on function public.create_room(text), public.join_room(text),
  public.submit_error(uuid, text, text) from public, anon;
grant execute on function public.create_room(text), public.join_room(text),
  public.submit_error(uuid, text, text) to authenticated;

-- Live updates. Realtime checks the select policy above for each subscriber.
alter publication supabase_realtime add table public.error_groups;
