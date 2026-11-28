-- Classic Ludo V1 Multiplayer Schema, RLS Policies, Realtime & Cleanup
-- Apply via Supabase CLI (`supabase db push`) or Supabase Dashboard SQL Editor.

create extension if not exists pgcrypto;

-- 1. Rooms table: authoritative match & lobby state
create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  host_user_id uuid not null,
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished')),
  max_players integer not null default 4 check (max_players between 2 and 4),
  timer_enabled boolean not null default true,
  state jsonb,
  state_version integer not null default 0,
  turn_deadline_at timestamptz,
  last_outcome jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes')
);

-- 2. Room players table: persistent membership via Supabase Anonymous Auth user_id
create table if not exists public.room_players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null,
  display_name text not null check (char_length(trim(display_name)) between 1 and 20),
  colour text not null check (colour in ('red', 'green', 'yellow', 'blue')),
  seat_order integer not null default 0,
  is_host boolean not null default false,
  joined_at timestamptz not null default now(),
  unique (room_id, user_id),
  unique (room_id, colour)
);

create index if not exists idx_rooms_expires_at on public.rooms (expires_at);
create index if not exists idx_room_players_room_id on public.room_players (room_id);
create index if not exists idx_room_players_user_id on public.room_players (user_id);

-- 3. Automatic updated_at trigger
create or replace function public.set_rooms_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_rooms_updated_at on public.rooms;
create trigger trg_rooms_updated_at
  before update on public.rooms
  for each row
  execute function public.set_rooms_updated_at();

-- 4. Non-recursive RLS membership helper
create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.room_players rp
    where rp.room_id = p_room_id
      and rp.user_id = auth.uid()
  );
$$;

-- 5. Expired room cleanup helper (invoked lazily + optional pg_cron schedule)
create or replace function public.cleanup_expired_rooms()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_count integer;
begin
  delete from public.rooms
  where expires_at < now();
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

-- 6. Row Level Security (clients can only SELECT rooms they belong to; all writes go through Edge Function)
alter table public.rooms enable row level security;
alter table public.room_players enable row level security;

drop policy if exists "Room members can view rooms" on public.rooms;
create policy "Room members can view rooms"
  on public.rooms
  for select
  to authenticated
  using (public.is_room_member(id));

drop policy if exists "Room members can view players" on public.room_players;
create policy "Room members can view players"
  on public.room_players
  for select
  to authenticated
  using (public.is_room_member(room_id));

-- 7. Realtime setup (replica identity full ensures DELETE events carry room_id for filters)
alter table public.rooms replica identity full;
alter table public.room_players replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rooms'
  ) then
    alter publication supabase_realtime add table public.rooms;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'room_players'
  ) then
    alter publication supabase_realtime add table public.room_players;
  end if;
end $$;

-- 8. Optional pg_cron schedule for automatic abandoned room expiration every 10 minutes
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'ludo-cleanup-expired-rooms',
      '*/10 * * * *',
      'select public.cleanup_expired_rooms();'
    );
  end if;
exception
  when others then
    null;
end $$;
