create extension if not exists btree_gist with schema extensions;
create extension if not exists pgcrypto with schema extensions;

create schema booking_engine;
revoke all on schema booking_engine from public, anon, authenticated;

alter table public.services add column buffer_minutes integer not null default 0 check (buffer_minutes between 0 and 180);
grant insert (buffer_minutes), update (buffer_minutes) on public.services to authenticated;

create table public.booking_settings (
  business_id uuid primary key references public.businesses on delete cascade,
  hold_minutes integer not null default 15 check (hold_minutes between 5 and 120),
  cancellation_terms text not null default 'Either participant can cancel online before the appointment starts. No payment is collected here.'
    check (char_length(btrim(cancellation_terms)) between 1 and 1000)
);

create table public.availability_rules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  opens integer not null check (opens between 0 and 1439),
  closes integer not null check (closes > opens and closes <= opens + 1440),
  unique (business_id, weekday, opens, closes)
);

create table public.availability_exceptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses on delete cascade,
  local_date date not null check (isfinite(local_date)),
  closed boolean not null,
  opens integer not null default 0 check (opens between 0 and 1439),
  closes integer not null default 0 check ((closed and opens = 0 and closes = 0) or
    (not closed and closes > opens and closes <= opens + 1440)),
  unique (business_id, local_date)
);

create table public.booking_invites (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses on delete cascade,
  token_hash bytea not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  redeemed_by uuid references auth.users on delete cascade,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  check ((redeemed_by is null) = (redeemed_at is null))
);
create index booking_invites_business_idx on public.booking_invites (business_id, created_at desc);
create index booking_invites_recipient_idx on public.booking_invites (redeemed_by, business_id, expires_at desc);

create type public.booking_status as enum (
  'requested', 'awaiting_confirmation', 'confirmed', 'in_progress', 'completed',
  'declined', 'expired', 'cancelled_customer', 'cancelled_professional', 'no_show'
);

create table public.booking_requests (
  id uuid primary key,
  business_id uuid not null references public.businesses on delete cascade,
  customer_id uuid not null references auth.users on delete cascade,
  service_id uuid references public.services on delete set null,
  invite_id uuid unique references public.booking_invites on delete set null,
  business_name text not null,
  service_name text not null,
  timezone text not null,
  requested_start timestamptz not null check (isfinite(requested_start)),
  duration_minutes integer not null check (duration_minutes between 5 and 1440),
  buffer_minutes integer not null check (buffer_minutes between 0 and 180),
  labor_cents integer not null check (labor_cents between 0 and 9999999),
  materials_cents integer not null check (materials_cents between 0 and 9999999),
  currency text not null check (currency = 'USD'),
  intake text not null default '' check (char_length(intake) <= 1200),
  status public.booking_status not null default 'requested',
  pending_quote_id uuid,
  request_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  check (status <> 'awaiting_confirmation' or pending_quote_id is not null),
  check (pending_quote_id is null or status in ('awaiting_confirmation', 'confirmed'))
);
create index booking_requests_business_idx on public.booking_requests (business_id, status, requested_start);
create index booking_requests_customer_idx on public.booking_requests (customer_id, created_at desc);
create index booking_requests_service_idx on public.booking_requests (service_id);

create table public.booking_quotes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.booking_requests on delete cascade,
  operation_id uuid not null,
  version integer not null check (version > 0),
  starts_at timestamptz not null check (isfinite(starts_at)),
  timezone text not null,
  duration_minutes integer not null check (duration_minutes between 5 and 1440),
  buffer_minutes integer not null check (buffer_minutes between 0 and 180),
  labor_cents integer not null check (labor_cents between 0 and 9999999),
  materials_cents integer not null check (materials_cents between 0 and 9999999),
  total_cents integer generated always as (labor_cents + materials_cents) stored,
  currency text not null check (currency = 'USD'),
  cancellation_terms text not null check (char_length(btrim(cancellation_terms)) between 1 and 1000),
  share_address boolean not null default false,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (request_id, id),
  unique (request_id, version),
  unique (request_id, operation_id),
  check (expires_at <= starts_at)
);
alter table public.booking_requests add constraint booking_requests_pending_quote_fk
  foreign key (id, pending_quote_id) references public.booking_quotes (request_id, id)
  deferrable initially deferred;

create table public.bookings (
  id uuid primary key references public.booking_requests on delete cascade,
  active_quote_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  first_confirmed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (id, active_quote_id) references public.booking_quotes (request_id, id)
);

create type public.reservation_status as enum ('held', 'confirmed', 'released');
create table public.booking_reservations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  request_id uuid not null,
  quote_id uuid not null unique,
  occupied tstzrange not null,
  status public.reservation_status not null,
  expires_at timestamptz,
  foreign key (business_id, request_id) references public.booking_requests (business_id, id) on delete cascade,
  foreign key (request_id, quote_id) references public.booking_quotes (request_id, id) on delete cascade,
  check (not isempty(occupied) and lower_inc(occupied) and not upper_inc(occupied) and
    isfinite(lower(occupied)) and isfinite(upper(occupied)) and not lower_inf(occupied) and not upper_inf(occupied)),
  check (status <> 'held' or expires_at is not null),
  -- During rescheduling the original interval and alternate hold may overlap for the same request.
  exclude using gist (business_id with =, request_id with <>, occupied with &&)
    where (status in ('held', 'confirmed'))
);
create unique index booking_reservations_one_hold on public.booking_reservations (request_id) where status = 'held';
create unique index booking_reservations_one_confirmed on public.booking_reservations (request_id) where status = 'confirmed';
create index booking_reservations_request_idx on public.booking_reservations (request_id);
create index booking_reservations_expiry_idx on public.booking_reservations (business_id, expires_at) where status = 'held';

create table public.booking_addresses (
  booking_id uuid primary key references public.bookings on delete cascade,
  exact_address text not null check (char_length(btrim(exact_address)) between 1 and 300)
);

create table public.booking_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.booking_requests on delete cascade,
  actor_id uuid references auth.users on delete set null,
  quote_id uuid,
  kind text not null check (kind in ('requested', 'quoted', 'reschedule_offered', 'accepted',
    'rescheduled', 'hold_expired', 'expired', 'declined', 'reschedule_rejected', 'cancelled',
    'in_progress', 'completed', 'no_show')),
  old_status public.booking_status,
  new_status public.booking_status not null,
  reason text not null default '' check (char_length(reason) <= 500),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (request_id, quote_id) references public.booking_quotes (request_id, id) on delete cascade
);
create index booking_events_request_idx on public.booking_events (request_id, created_at);
create index booking_events_actor_idx on public.booking_events (actor_id);
create unique index booking_events_quote_accepted_once on public.booking_events (quote_id)
  where kind in ('accepted', 'rescheduled');

alter table public.booking_settings enable row level security;
alter table public.availability_rules enable row level security;
alter table public.availability_exceptions enable row level security;
alter table public.booking_invites enable row level security;
alter table public.booking_requests enable row level security;
alter table public.booking_quotes enable row level security;
alter table public.bookings enable row level security;
alter table public.booking_reservations enable row level security;
alter table public.booking_addresses enable row level security;
alter table public.booking_events enable row level security;

revoke all on public.booking_settings, public.availability_rules, public.availability_exceptions,
  public.booking_invites, public.booking_requests, public.booking_quotes, public.bookings,
  public.booking_reservations, public.booking_addresses, public.booking_events from public, anon, authenticated;
grant select on public.booking_settings, public.availability_rules, public.availability_exceptions,
  public.booking_requests, public.booking_quotes, public.bookings, public.booking_addresses, public.booking_events to authenticated;
grant select (id, business_id, expires_at, created_at, redeemed_at, revoked_at) on public.booking_invites to authenticated;

create policy booking_settings_owner on public.booking_settings for select to authenticated
  using (business_id in (select id from public.businesses where owner_id = (select auth.uid())));
create policy availability_rules_owner on public.availability_rules for select to authenticated
  using (business_id in (select id from public.businesses where owner_id = (select auth.uid())));
create policy availability_exceptions_owner on public.availability_exceptions for select to authenticated
  using (business_id in (select id from public.businesses where owner_id = (select auth.uid())));
create policy booking_invites_owner on public.booking_invites for select to authenticated
  using (business_id in (select id from public.businesses where owner_id = (select auth.uid())));

create policy booking_requests_participant on public.booking_requests for select to authenticated
  using (customer_id = (select auth.uid()) or
    business_id in (select id from public.businesses where owner_id = (select auth.uid())));
create policy booking_quotes_participant on public.booking_quotes for select to authenticated
  using (exists (select 1 from public.booking_requests r where r.id = request_id));
create policy bookings_participant on public.bookings for select to authenticated
  using (exists (select 1 from public.booking_requests r where r.id = bookings.id));
create policy booking_events_participant on public.booking_events for select to authenticated
  using (exists (select 1 from public.booking_requests r where r.id = request_id));
create policy booking_addresses_confirmed_participant on public.booking_addresses for select to authenticated
  using (exists (select 1 from public.booking_requests r where r.id = booking_id and r.status in ('confirmed', 'in_progress')));

create table booking_engine.quote_addresses (
  quote_id uuid primary key references public.booking_quotes on delete cascade,
  exact_address text not null check (char_length(btrim(exact_address)) between 1 and 300)
);
alter table booking_engine.quote_addresses enable row level security;
