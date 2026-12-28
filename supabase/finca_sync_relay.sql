-- Ejecutar una sola vez en Supabase SQL Editor:
-- https://supabase.com/dashboard/project/xvvjvhghwunrbxymxjlw/sql/new

create table if not exists public.finca_sync_relay (
  id uuid primary key default gen_random_uuid(),
  room_hash text not null check (length(room_hash) = 64),
  sender text not null check (sender in ('pc', 'mobile')),
  target text not null check (target in ('pc', 'mobile')),
  payload_enc text not null check (length(payload_enc) <= 500000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);

create index if not exists idx_finca_sync_relay_lookup
  on public.finca_sync_relay (room_hash, target, created_at);

alter table public.finca_sync_relay enable row level security;

grant usage on schema public to anon, authenticated;
grant select, insert, delete on public.finca_sync_relay to anon, authenticated;

drop policy if exists "relay_select_by_room" on public.finca_sync_relay;
create policy "relay_select_by_room"
  on public.finca_sync_relay for select
  to anon, authenticated
  using (
    room_hash = coalesce((current_setting('request.headers', true)::json ->> 'x-finca-room'), '')
  );

drop policy if exists "relay_insert_by_room" on public.finca_sync_relay;
create policy "relay_insert_by_room"
  on public.finca_sync_relay for insert
  to anon, authenticated
  with check (
    room_hash = coalesce((current_setting('request.headers', true)::json ->> 'x-finca-room'), '')
  );

drop policy if exists "relay_delete_by_room" on public.finca_sync_relay;
create policy "relay_delete_by_room"
  on public.finca_sync_relay for delete
  to anon, authenticated
  using (
    room_hash = coalesce((current_setting('request.headers', true)::json ->> 'x-finca-room'), '')
  );
