-- Esquema de seguridad y clave foránea única en Supabase
-- Ejecutar en Supabase SQL Editor:
-- https://supabase.com/dashboard/project/xvvjvhghwunrbxymxjlw/sql/new

-- 1. Tabla maestra de salas autorizadas (clave foránea por hash SHA-256 del código único)
create table if not exists public.finca_rooms (
  room_hash text primary key check (room_hash ~ '^[0-9a-f]{64}$'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.finca_rooms enable row level security;

revoke all on table public.finca_rooms from public, anon, authenticated;
grant usage on schema public to anon, authenticated;
grant select on table public.finca_rooms to anon, authenticated;

drop policy if exists "rooms_select_by_header" on public.finca_rooms;
create policy "rooms_select_by_header"
  on public.finca_rooms for select
  to anon, authenticated
  using (
    active = true
    and room_hash = coalesce((current_setting('request.headers', true)::json ->> 'x-finca-room'), '')
  );

-- Registrar únicamente el hash SHA-256 de tu código privado ('finca-room:<TU_CODIGO_UNICO>'):
-- insert into public.finca_rooms (room_hash, active)
-- values (encode(sha256('finca-room:<TU_CODIGO_UNICO>'::bytea), 'hex'), true)
-- on conflict (room_hash) do nothing;

-- 2. Tabla de sincronización cifrada de extremo a extremo (AES-256-GCM + DEFLATE)
create table if not exists public.finca_sync_relay (
  id uuid primary key default gen_random_uuid(),
  room_hash text not null references public.finca_rooms (room_hash) on delete cascade check (room_hash ~ '^[0-9a-f]{64}$'),
  sender text not null check (sender in ('pc', 'mobile')),
  target text not null check (target in ('pc', 'mobile')),
  payload_enc text not null check (length(payload_enc) <= 2000000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);

create index if not exists idx_finca_sync_relay_lookup
  on public.finca_sync_relay (room_hash, target, created_at);

alter table public.finca_sync_relay enable row level security;

revoke all on table public.finca_sync_relay from public, anon, authenticated;
grant select, insert, delete on table public.finca_sync_relay to anon, authenticated;

drop policy if exists "relay_select_by_room" on public.finca_sync_relay;
create policy "relay_select_by_room"
  on public.finca_sync_relay for select
  to anon, authenticated
  using (
    room_hash = coalesce((current_setting('request.headers', true)::json ->> 'x-finca-room'), '')
    and expires_at > now()
  );

drop policy if exists "relay_insert_by_room" on public.finca_sync_relay;
create policy "relay_insert_by_room"
  on public.finca_sync_relay for insert
  to anon, authenticated
  with check (
    room_hash = coalesce((current_setting('request.headers', true)::json ->> 'x-finca-room'), '')
    and created_at >= now() - interval '5 minutes'
    and expires_at <= now() + interval '31 days'
  );

drop policy if exists "relay_delete_by_room" on public.finca_sync_relay;
create policy "relay_delete_by_room"
  on public.finca_sync_relay for delete
  to anon, authenticated
  using (
    room_hash = coalesce((current_setting('request.headers', true)::json ->> 'x-finca-room'), '')
  );
