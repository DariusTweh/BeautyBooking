-- The C2 provider integration has one mode. This schema is outside PostgREST.
create schema stripe_sandbox;
revoke all on schema stripe_sandbox from public, anon, authenticated, service_role;

do $$
begin
  if not exists (select from pg_roles where rolname = 'beauty_sandbox_worker') then
    create role beauty_sandbox_worker nologin noinherit nobypassrls;
  end if;
end;
$$;
grant usage on schema stripe_sandbox to beauty_sandbox_worker;

create table stripe_sandbox.sellers (
  business_id uuid primary key references public.businesses,
  account_id text unique not null check (account_id ~ '^acct_[A-Za-z0-9]+$'),
  active boolean not null default true,
  standard_after timestamptz not null,
  instant_after timestamptz,
  instant_destination text check (instant_destination ~ '^(ba|card)_[A-Za-z0-9]+$'),
  instant_cost_bps integer check (instant_cost_bps between 0 and 9999),
  paused_reason text,
  check ((instant_destination is null) = (instant_cost_bps is null))
);

create table stripe_sandbox.snapshots (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.booking_requests,
  quote_id uuid not null,
  business_id uuid not null references stripe_sandbox.sellers,
  customer_id uuid not null references auth.users,
  hold_expires_at timestamptz not null,
  labor integer not null check (labor >= 0),
  materials integer not null check (materials >= 0),
  deposit integer not null check (deposit between 0 and labor + materials),
  protection integer not null check (protection = 299),
  currency text not null default 'usd' check (currency = 'usd'),
  pricing_version text not null default 'sandbox-usd-1' check (pricing_version = 'sandbox-usd-1'),
  cancellation_terms text not null,
  consent_at timestamptz not null default clock_timestamp(),
  unique (booking_id, quote_id),
  foreign key (booking_id, quote_id) references public.booking_quotes(request_id, id)
);
create index stripe_snapshots_seller_idx on stripe_sandbox.snapshots (business_id, customer_id);

create table stripe_sandbox.checkouts (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references stripe_sandbox.snapshots,
  phase text not null check (phase in ('deposit','balance')),
  amount integer not null check (amount > 0),
  session_id text unique,
  expires_at timestamptz not null,
  consent_at timestamptz not null default clock_timestamp(),
  status text not null default 'creating' check (status in ('creating','open','expired','captured','review'))
);
create unique index stripe_one_active_checkout on stripe_sandbox.checkouts (snapshot_id, phase)
  where status in ('creating','open','captured','review');

create table stripe_sandbox.charges (
  id text primary key,
  intent_id text not null,
  checkout_id uuid not null references stripe_sandbox.checkouts,
  booking_id uuid not null references public.booking_requests,
  phase text not null check (phase in ('deposit','balance')),
  gross integer not null check (gross > 0),
  currency text not null,
  disposition text not null check (disposition in ('accepted','refund_due','review')),
  recorded_at timestamptz not null default clock_timestamp(),
  balance_txn text,
  external_refunded integer not null default 0 check (external_refunded between 0 and gross)
);
create index stripe_charges_checkout_idx on stripe_sandbox.charges (checkout_id);
create index stripe_charges_intent_idx on stripe_sandbox.charges (intent_id);
create unique index stripe_checkout_accepted_phase on stripe_sandbox.charges (booking_id, phase)
  where disposition='accepted';

create table stripe_sandbox.evidence (
  booking_id uuid primary key references public.booking_requests,
  introduction_reference text not null check (char_length(introduction_reference) between 1 and 200),
  earlier_or_direct_relationship boolean not null default false,
  disputed boolean not null default false
);
create table stripe_sandbox.acquisitions (
  business_id uuid not null,
  customer_id uuid not null,
  booking_id uuid not null unique references public.booking_requests,
  assessed integer not null check (assessed between 1 and 4000),
  primary key (business_id, customer_id)
);

create table stripe_sandbox.inbox (
  id text primary key,
  kind text not null,
  account_id text not null,
  object_id text not null,
  provider_created bigint not null,
  received_at timestamptz not null default clock_timestamp(),
  next_attempt_at timestamptz not null default clock_timestamp(),
  attempts integer not null default 0,
  processed_at timestamptz,
  last_error text
);
create index stripe_inbox_waiting on stripe_sandbox.inbox (next_attempt_at, received_at) where processed_at is null;

create table stripe_sandbox.cash (
  account_id text not null,
  transaction_id text not null,
  source_id text,
  kind text not null,
  currency text not null,
  gross bigint not null,
  fee bigint not null,
  net bigint not null check (gross - fee = net),
  availability text not null check (availability in ('pending','available')),
  available_at timestamptz not null,
  primary key (account_id, transaction_id)
);

create table stripe_sandbox.disputes (
  id text primary key,
  charge_id text not null references stripe_sandbox.charges,
  amount integer not null check (amount > 0),
  status text not null,
  reason text not null
);
create index stripe_disputes_charge_idx on stripe_sandbox.disputes (charge_id);

create table stripe_sandbox.refunds (
  id text primary key,
  charge_id text not null references stripe_sandbox.charges,
  amount integer not null check (amount > 0),
  status text not null,
  job_id uuid
);
create index stripe_refunds_charge_idx on stripe_sandbox.refunds (charge_id);

create table stripe_sandbox.jobs (
  id uuid primary key default gen_random_uuid(),
  operation text not null check (operation in ('expire','refund','transfer','reversal','payout')),
  operation_key text not null unique,
  input jsonb not null check (jsonb_typeof(input)='object'),
  created_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  next_attempt_at timestamptz not null default clock_timestamp(),
  status text not null default 'queued' check (status in ('queued','submitted','review')),
  attempts integer not null default 0,
  result_id text,
  last_error text
);
create index stripe_jobs_waiting on stripe_sandbox.jobs (next_attempt_at, created_at) where status='queued';

create table stripe_sandbox.transfers (
  job_id uuid primary key references stripe_sandbox.jobs,
  charge_id text not null unique references stripe_sandbox.charges,
  business_id uuid not null references stripe_sandbox.sellers,
  amount integer not null check (amount >= 0),
  commission integer not null check (commission >= 0),
  service_processing integer not null check (service_processing >= 0),
  provider_id text unique,
  reversed integer not null default 0 check (reversed between 0 and amount),
  connected_available boolean not null default false
);
create index stripe_transfers_business_idx on stripe_sandbox.transfers (business_id);

create table stripe_sandbox.payout_quotes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references stripe_sandbox.sellers,
  destination text not null,
  destination_last4 text check (destination_last4 ~ '^[0-9]{4}$'),
  gross integer not null check (gross > 0),
  fee integer not null check (fee between 0 and gross - 1),
  net integer generated always as (gross-fee) stored,
  expires_at timestamptz not null,
  consent_at timestamptz
);

create table stripe_sandbox.payouts (
  job_id uuid primary key references stripe_sandbox.jobs,
  business_id uuid not null references stripe_sandbox.sellers,
  quote_id uuid unique references stripe_sandbox.payout_quotes,
  created_at timestamptz not null default clock_timestamp(),
  gross integer not null check (gross > 0),
  net integer not null check (net between 1 and gross),
  method text not null check (method in ('standard','instant')),
  provider_id text unique,
  status text not null default 'reserved' check (status in ('reserved','pending','in_transit','paid','failed','canceled','review')),
  arrival_at timestamptz,
  check (method = 'instant' or net=gross)
);
create index stripe_payouts_business_idx on stripe_sandbox.payouts (business_id, created_at);

create table stripe_sandbox.payout_allocations (
  payout_job uuid not null references stripe_sandbox.payouts,
  transfer_job uuid not null references stripe_sandbox.transfers,
  cents integer not null check (cents > 0),
  primary key (payout_job, transfer_job)
);
create index stripe_payout_alloc_transfer_idx on stripe_sandbox.payout_allocations (transfer_job);

-- Each Stripe balance transaction contributes three signed, balanced ledger lines.
-- The raw Stripe reference is retained for reconciling the other side of a transfer.
create view stripe_sandbox.journal with (security_invoker=true) as
select account_id, transaction_id, currency, kind, entries.ledger_account, entries.cents
from stripe_sandbox.cash
cross join lateral (values ('processor_balance',net), ('processor_fee',fee), ('processor_clearing',-gross)) entries(ledger_account,cents)
where entries.cents<>0;

-- Preserve the existing booking transaction and prevent its public command from
-- bypassing a sandbox checkout. Only the verified worker calls the internal command.
alter function booking_engine.quote_accept(uuid, uuid) rename to quote_accept_without_payment_gate;
revoke execute on function booking_engine.quote_accept_without_payment_gate(uuid, uuid) from public, anon, authenticated, service_role;

create function booking_engine.quote_accept(wanted uuid, version_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare item public.booking_requests;
begin
  item := booking_engine.lock_request(wanted, booking_engine.actor());
  if exists (select from stripe_sandbox.snapshots where booking_id=item.id and quote_id=version_id)
     and item.status='awaiting_confirmation' then
    raise exception 'This quote requires sandbox checkout.' using errcode='42501';
  end if;
  return booking_engine.quote_accept_without_payment_gate(wanted, version_id);
end;
$$;
revoke execute on function booking_engine.quote_accept(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function booking_engine.quote_accept(uuid, uuid) to authenticated;
create or replace function public.booking_quote_accept(wanted uuid, version_id uuid) returns uuid
language sql set search_path = '' as $$ select booking_engine.quote_accept(wanted, version_id); $$;

create function stripe_sandbox.prepare_checkout(actor uuid, wanted uuid, wanted_quote uuid, installment text)
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.booking_requests; q public.booking_quotes; s stripe_sandbox.snapshots;
  existing stripe_sandbox.checkouts; hold_time timestamptz; total integer; created uuid;
begin
  r := booking_engine.lock_request(wanted, actor);
  if r.customer_id<>actor or not exists (select from auth.users where id=actor and email_confirmed_at is not null and not is_anonymous)
     or not exists (select from stripe_sandbox.sellers where business_id=r.business_id and active and paused_reason is null)
     or exists (select from public.businesses where id=r.business_id and status='suspended') then
    raise exception 'Sandbox checkout is unavailable.' using errcode='42501';
  end if;
  if installment='deposit' then
    if r.status<>'awaiting_confirmation' or r.pending_quote_id is distinct from wanted_quote then
      raise exception 'This quote is no longer current.' using errcode='22023';
    end if;
    select * into q from public.booking_quotes where id=wanted_quote and request_id=wanted;
    select expires_at into hold_time from public.booking_reservations
      where quote_id=q.id and status='held' and expires_at>clock_timestamp();
    if hold_time is null then raise exception 'The booking hold has expired.' using errcode='22023'; end if;
    insert into stripe_sandbox.snapshots (booking_id,quote_id,business_id,customer_id,hold_expires_at,labor,materials,deposit,protection,cancellation_terms)
    values (wanted,q.id,r.business_id,actor,hold_time,q.labor_cents,q.materials_cents,
      case when q.total_cents between 5001 and 5049 then q.total_cents-50 else least(5000,q.total_cents) end,299,
      'Sandbox only. Cancellation, no-show or an expired booking hold routes captured test funds for a full test refund.')
    on conflict (booking_id,quote_id) do nothing;
    select * into s from stripe_sandbox.snapshots where booking_id=wanted and quote_id=wanted_quote;
    total:=s.deposit+s.protection;
  elsif installment='balance' then
    select s1.* into s from stripe_sandbox.snapshots s1
    join stripe_sandbox.checkouts c on c.snapshot_id=s1.id
    join stripe_sandbox.charges captured on captured.checkout_id=c.id and captured.disposition='accepted' and captured.phase='deposit'
    where s1.booking_id=wanted;
    if r.status<>'completed' or s.id is null then
      raise exception 'The balance is due after completion.' using errcode='22023';
    end if;
    total:=s.labor+s.materials-s.deposit;
    hold_time:=clock_timestamp()+interval '24 hours';
  else
    raise exception 'Unknown installment.' using errcode='22023';
  end if;
  if total<50 then raise exception 'This installment is below the sandbox card minimum.' using errcode='22023'; end if;
  select * into existing from stripe_sandbox.checkouts where snapshot_id=s.id and phase=installment and status<>'expired';
  if existing.id is not null then
    if existing.status not in ('open','creating') or existing.expires_at<=clock_timestamp() then
      raise exception 'This installment is already closed or awaiting review.' using errcode='22023';
    end if;
    return existing.id;
  end if;
  insert into stripe_sandbox.checkouts (snapshot_id,phase,amount,expires_at)
    values (s.id,installment,total,hold_time) returning id into created;
  return created;
end;
$$;

create function stripe_sandbox.apply_capture(attempt uuid, payment_intent text, charge text, cents integer, captured_currency text)
returns text language plpgsql security definer set search_path='' as $$
declare c stripe_sandbox.checkouts; s stripe_sandbox.snapshots; r public.booking_requests;
  disposition text; confirmed uuid;
begin
  select * into c from stripe_sandbox.checkouts where id=attempt;
  select * into s from stripe_sandbox.snapshots where id=c.snapshot_id;
  if s.id is null then return 'unmatched'; end if;
  r := booking_engine.lock_request(s.booking_id,s.customer_id);
  select status, expires_at into c.status,c.expires_at from stripe_sandbox.checkouts where id=attempt for update;
  select recorded.disposition into disposition from stripe_sandbox.charges recorded where recorded.id=charge
    and recorded.checkout_id=attempt and recorded.intent_id=payment_intent and recorded.gross=cents
    and recorded.currency=captured_currency;
  if found then return disposition; end if;
  if exists (select from stripe_sandbox.charges where id=charge) then return 'conflict'; end if;
  if c.amount<>cents or captured_currency<>s.currency then disposition:='review';
  elsif c.status not in ('creating','open') or c.expires_at<=clock_timestamp() or exists (
    select from stripe_sandbox.charges paid where paid.booking_id=s.booking_id and paid.phase=c.phase and paid.disposition='accepted'
  ) then disposition:='refund_due';
  elsif c.phase='balance' then
    disposition:=case when r.status='completed' then 'accepted' else 'refund_due' end;
  elsif r.status='awaiting_confirmation' and r.pending_quote_id=s.quote_id
    and not exists (select from public.businesses where id=r.business_id and status='suspended') then
    -- Only this restricted worker entry point can bind a verified capture to the quote.
    perform set_config('request.jwt.claims',jsonb_build_object('sub',s.customer_id)::text,true);
    confirmed:=booking_engine.quote_accept_without_payment_gate(s.booking_id,s.quote_id);
    disposition:=case when confirmed is not null then 'accepted' else 'refund_due' end;
  else disposition:='refund_due';
  end if;
  insert into stripe_sandbox.charges (id,intent_id,checkout_id,booking_id,phase,gross,currency,disposition)
    values (charge,payment_intent,attempt,s.booking_id,c.phase,cents,captured_currency,disposition);
  if disposition='accepted' then update stripe_sandbox.checkouts set status='captured' where id=attempt;
  elsif disposition='review' then update stripe_sandbox.checkouts set status='review' where id=attempt and status<>'captured';
  elsif disposition='refund_due' then
    update stripe_sandbox.checkouts set status='expired' where id=attempt and status in ('creating','open');
    insert into stripe_sandbox.jobs (operation,operation_key,input)
      values ('refund','refund:'||charge,jsonb_build_object('charge',charge,'amount',cents,'reason','late_or_duplicate_capture'))
      on conflict (operation_key) do nothing;
  end if;
  return disposition;
end;
$$;

-- Narrow lifecycle information used by the worker. No address, intake or Auth fields.
create view stripe_sandbox.booking_status as
  select r.id, r.status from public.booking_requests r where exists (select from stripe_sandbox.snapshots s where s.booking_id=r.id);

-- RLS remains enabled for all money tables. Only the dedicated worker has policies.
do $$
declare relation record;
begin
  for relation in select tablename from pg_tables where schemaname='stripe_sandbox' loop
    execute format('alter table stripe_sandbox.%I enable row level security', relation.tablename);
    execute format('revoke all on stripe_sandbox.%I from public, anon, authenticated, service_role', relation.tablename);
    execute format('create policy worker on stripe_sandbox.%I for all to beauty_sandbox_worker using (true) with check (true)', relation.tablename);
  end loop;
end;
$$;
grant select on all tables in schema stripe_sandbox to beauty_sandbox_worker;
grant insert,update on stripe_sandbox.inbox,stripe_sandbox.jobs,stripe_sandbox.refunds,stripe_sandbox.disputes,
  stripe_sandbox.payouts,stripe_sandbox.payout_quotes,stripe_sandbox.transfers to beauty_sandbox_worker;
grant insert on stripe_sandbox.payout_allocations,stripe_sandbox.acquisitions,stripe_sandbox.cash to beauty_sandbox_worker;
grant update (availability) on stripe_sandbox.cash to beauty_sandbox_worker;
grant update (session_id,status) on stripe_sandbox.checkouts to beauty_sandbox_worker;
grant update (balance_txn,external_refunded) on stripe_sandbox.charges to beauty_sandbox_worker;
grant update (paused_reason) on stripe_sandbox.sellers to beauty_sandbox_worker;
revoke execute on all functions in schema stripe_sandbox from public, anon, authenticated, service_role;
grant execute on function stripe_sandbox.prepare_checkout(uuid,uuid,uuid,text),
  stripe_sandbox.apply_capture(uuid,text,text,integer,text) to beauty_sandbox_worker;

create function stripe_sandbox.first_acquisition(wanted uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.booking_requests r
    join stripe_sandbox.evidence e on e.booking_id=r.id and not e.earlier_or_direct_relationship and not e.disputed
    join public.booking_events completed on completed.request_id=r.id and completed.kind='completed'
    where r.id=wanted and r.status='completed' and not exists (
      select from public.booking_requests prior
      join public.booking_events event on event.request_id=prior.id and event.kind='completed'
      where prior.business_id=r.business_id and prior.customer_id=r.customer_id and prior.id<>r.id
        and (event.created_at,event.id)<(completed.created_at,completed.id)
    )
  );
$$;
revoke execute on function stripe_sandbox.first_acquisition(uuid) from public, anon, authenticated, service_role;
grant execute on function stripe_sandbox.first_acquisition(uuid) to beauty_sandbox_worker;
