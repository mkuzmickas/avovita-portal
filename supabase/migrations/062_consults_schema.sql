-- 062_consults_schema.sql
--
-- Introduces the consult / OligoScan booking flow running out of
-- 204 Cougartown Close SW. Jenna delivers these; clients pick a
-- specific day + time from her published availability and pay at
-- booking (different from the test flow, which picks a collection
-- window and is handled by FloLabs).
--
-- Products (hardcoded in src/lib/consults/products.ts):
--   consult          — 60 min in-person consult, $249
--   consult_virtual  — 60 min virtual (Zoom) consult, $249
--   oligoscan        — 90 min OligoScan + consult, $399 (in-person only)
--
-- Availability model:
--   * Weekly recurring rules (start_time + weekday + allowed products).
--   * Per-weekday hard end time (Jenna's school-pickup boundary — Tue
--     and Thu must wrap by 14:30).
--   * Per-date overrides ('block' or 'add') for vacation / one-offs.
--   * Holds for the lifetime of a Stripe checkout session, so two
--     clients can't grab the same slot in parallel.
--
-- Consult bookings are orders with order_type='consult' and
-- collection_mode ∈ ('consult','consult_virtual','oligoscan'), so the
-- existing /admin/clinic day view picks them up automatically.

-- ─── 1. Extend orders.collection_mode check constraint ───────────────
alter table public.orders
  drop constraint if exists orders_collection_mode_check;
alter table public.orders
  add constraint orders_collection_mode_check
    check (collection_mode is null or collection_mode in (
      'mobile','clinic','out_of_town','consult','consult_virtual','oligoscan'
    ));

-- ─── 2. Extend orders.order_type check constraint ────────────────────
alter table public.orders
  drop constraint if exists orders_order_type_check;
alter table public.orders
  add constraint orders_order_type_check
    check (order_type in ('tests','products','consult'));

-- ─── 3. Zoom + reminder + SMS opt-in columns on orders ───────────────
alter table public.orders
  add column if not exists zoom_meeting_id        text,
  add column if not exists zoom_join_url          text,
  add column if not exists zoom_start_url         text,
  add column if not exists reminder_sent_at       timestamptz,
  add column if not exists sms_reminders_opted_in boolean not null default true;

comment on column public.orders.zoom_join_url is
  'Client-facing Zoom join URL for virtual consults. NULL for in-person.';
comment on column public.orders.zoom_start_url is
  'Host/start URL for Zoom. Admin-only — never send to the client.';
comment on column public.orders.reminder_sent_at is
  '2-hour-before reminder email+SMS send time. NULL = not sent yet.';
comment on column public.orders.sms_reminders_opted_in is
  'Client agreed to receive an SMS reminder 2 hours before appointment.';

-- ─── 4. consult_availability_rules ──────────────────────────────────
create table if not exists public.consult_availability_rules (
  id               uuid primary key default gen_random_uuid(),
  weekday          smallint not null check (weekday between 0 and 6),
  start_time       time not null,
  allowed_products text[] not null
    check (array_length(allowed_products, 1) > 0
           and allowed_products <@ ARRAY['consult','consult_virtual','oligoscan']::text[]),
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (weekday, start_time)
);

comment on table public.consult_availability_rules is
  'Weekly recurring slot starts. weekday 0=Sunday..6=Saturday, matching JS Date.getDay().';

create index if not exists consult_availability_rules_weekday_idx
  on public.consult_availability_rules (weekday, start_time)
  where active;

-- ─── 5. consult_weekday_settings ────────────────────────────────────
create table if not exists public.consult_weekday_settings (
  weekday        smallint primary key check (weekday between 0 and 6),
  hard_end_time  time,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

comment on table public.consult_weekday_settings is
  'Per-weekday hard wrap time. A slot is only offerable if start + duration <= hard_end_time. NULL = no wrap constraint.';

-- ─── 6. consult_availability_overrides ──────────────────────────────
create table if not exists public.consult_availability_overrides (
  id               uuid primary key default gen_random_uuid(),
  date             date not null,
  kind             text not null check (kind in ('block','add')),
  start_time       time,
  end_time         time,
  reason           text,
  allowed_products text[],
  active           boolean not null default true,
  created_at       timestamptz not null default now()
);

comment on table public.consult_availability_overrides is
  'Per-date adjustments. kind=block removes availability in [start_time,end_time] (NULL,NULL = whole day). kind=add offers an extra slot.';

create index if not exists consult_availability_overrides_date_idx
  on public.consult_availability_overrides (date)
  where active;

-- ─── 7. consult_slot_holds ──────────────────────────────────────────
create table if not exists public.consult_slot_holds (
  id                 uuid primary key default gen_random_uuid(),
  appointment_at     timestamptz not null,
  appointment_end_at timestamptz not null,
  product_slug       text not null check (product_slug in ('consult','consult_virtual','oligoscan')),
  stripe_session_id  text unique,
  client_email       text,
  expires_at         timestamptz not null,
  consumed_at        timestamptz,
  created_at         timestamptz not null default now()
);

comment on table public.consult_slot_holds is
  'Short-lived slot holds for the duration of a Stripe checkout session. Cleared on webhook completion (consumed_at set) or lazily as expires_at passes.';

create index if not exists consult_slot_holds_window_idx
  on public.consult_slot_holds (appointment_at, appointment_end_at)
  where consumed_at is null;

create index if not exists consult_slot_holds_expiry_idx
  on public.consult_slot_holds (expires_at)
  where consumed_at is null;

-- ─── 8. Seed initial availability ───────────────────────────────────
--   Tuesday (weekday 2): 12:00 + 13:00
--   Thursday (weekday 4): 10:00 + 11:00 + 13:00
--   Hard wrap: 14:30 on Tue + Thu (Jenna school pickup)
insert into public.consult_availability_rules (weekday, start_time, allowed_products) values
  (2, '12:00', ARRAY['consult','consult_virtual','oligoscan']),
  (2, '13:00', ARRAY['consult','consult_virtual','oligoscan']),
  (4, '10:00', ARRAY['consult','consult_virtual','oligoscan']),
  (4, '11:00', ARRAY['consult','consult_virtual','oligoscan']),
  (4, '13:00', ARRAY['consult','consult_virtual','oligoscan'])
on conflict (weekday, start_time) do nothing;

insert into public.consult_weekday_settings (weekday, hard_end_time) values
  (2, '14:30'),
  (4, '14:30')
on conflict (weekday) do nothing;
