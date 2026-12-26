-- An unbound attempt may already have a Session at Stripe. Mark dispatch before
-- making the provider call so only provably unsent attempts can be retired locally.
alter table stripe_sandbox.checkouts add column dispatched_at timestamptz;
update stripe_sandbox.checkouts set dispatched_at=consent_at where status in ('creating','open');
grant update (dispatched_at) on stripe_sandbox.checkouts to beauty_sandbox_worker;

create or replace view stripe_sandbox.booking_status as
  select r.id, r.status, r.pending_quote_id from public.booking_requests r
  where exists (select from stripe_sandbox.snapshots s where s.booking_id=r.id);

create or replace function booking_engine.quote_accept(wanted uuid, version_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare item public.booking_requests;
begin
  item := booking_engine.lock_request(wanted, booking_engine.actor());
  if item.status='awaiting_confirmation' and item.pending_quote_id=version_id and (
    exists (select from stripe_sandbox.sellers where business_id=item.business_id and active and paused_reason is null)
    or exists (select from stripe_sandbox.snapshots where booking_id=wanted and quote_id=version_id)
  ) then
    raise exception 'This quote requires sandbox checkout.' using errcode='42501';
  end if;
  return booking_engine.quote_accept_without_payment_gate(wanted,version_id);
end;
$$;

alter function stripe_sandbox.prepare_checkout(uuid,uuid,uuid,text) rename to prepare_checkout_obligation;
revoke execute on function stripe_sandbox.prepare_checkout_obligation(uuid,uuid,uuid,text) from beauty_sandbox_worker;

create function stripe_sandbox.prepare_checkout(actor uuid, wanted uuid, wanted_quote uuid, installment text)
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.booking_requests;
begin
  r := booking_engine.lock_request(wanted,actor);
  if r.customer_id<>actor then
    raise exception 'Sandbox checkout is unavailable.' using errcode='42501';
  end if;
  if installment='deposit' and exists (
    select from stripe_sandbox.checkouts c join stripe_sandbox.snapshots s on s.id=c.snapshot_id
    where s.booking_id=wanted and s.quote_id<>wanted_quote and c.phase='deposit' and c.status<>'expired'
  ) then
    raise exception 'The previous deposit checkout must close first.' using errcode='22023';
  end if;
  return stripe_sandbox.prepare_checkout_obligation(actor,wanted,wanted_quote,installment);
end;
$$;
revoke all on function stripe_sandbox.prepare_checkout(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function stripe_sandbox.prepare_checkout(uuid,uuid,uuid,text) to beauty_sandbox_worker;

create or replace function stripe_sandbox.recover_confirmed_checkout(actor uuid, wanted uuid, wanted_quote uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.booking_requests; q public.booking_quotes; s stripe_sandbox.snapshots;
  existing stripe_sandbox.checkouts; deadline timestamptz; created uuid;
begin
  r := booking_engine.lock_request(wanted,actor);
  if r.id is null or r.customer_id<>actor or r.status<>'confirmed' or not exists (
       select from public.bookings b where b.id=wanted and b.active_quote_id=wanted_quote and b.starts_at>clock_timestamp()
     )
     or exists (select from stripe_sandbox.charges c where c.booking_id=wanted and c.phase='deposit'
       and (c.disposition in ('accepted','review') or c.external_refunded<c.gross))
     or trust_ops.financial_hold(wanted)
     or not exists (select from auth.users where id=actor and email_confirmed_at is not null and not is_anonymous)
     or not exists (select from stripe_sandbox.sellers where business_id=r.business_id and active and paused_reason is null)
     or exists (select from public.businesses where id=r.business_id and status='suspended') then
    raise exception 'This confirmed booking is not eligible for sandbox payment recovery.' using errcode='42501';
  end if;

  -- Rescheduling creates a new scheduling quote. The original accepted quote
  -- remains the price obligation, including any prior Checkout Session.
  select original.* into q from public.booking_events e
    join public.booking_quotes original on original.id=e.quote_id and original.request_id=e.request_id
    where e.request_id=wanted and e.kind='accepted';
  if q.id is null then
    raise exception 'The original accepted quote is unavailable.' using errcode='22023';
  end if;
  select * into s from stripe_sandbox.snapshots where booking_id=wanted and quote_id=q.id;
  deadline := least(clock_timestamp()+interval '31 minutes', (select starts_at from public.bookings where id=wanted));
  if exists (
    select from stripe_sandbox.checkouts c join stripe_sandbox.snapshots candidate on candidate.id=c.snapshot_id
    where candidate.booking_id=wanted and candidate.quote_id<>q.id and c.phase='deposit' and c.status<>'expired'
  ) then
    raise exception 'The previous deposit checkout must close first.' using errcode='22023';
  end if;
  if s.id is null then
    insert into stripe_sandbox.snapshots (booking_id,quote_id,business_id,customer_id,hold_expires_at,labor,materials,deposit,protection,cancellation_terms)
      values (wanted,q.id,r.business_id,actor,deadline,q.labor_cents,q.materials_cents,
        case when q.total_cents between 5001 and 5049 then q.total_cents-50 else least(5000,q.total_cents) end,299,
        'Sandbox recovery for an already-confirmed test booking. No live funds are collected.') returning * into s;
  end if;
  select * into existing from stripe_sandbox.checkouts where snapshot_id=s.id and phase='deposit' and status<>'expired';
  if existing.id is not null then
    if existing.status in ('open','creating') and existing.expires_at>clock_timestamp() then
      return existing.id;
    end if;
    update stripe_sandbox.checkouts set status='expired' where id=existing.id and status='creating'
      and dispatched_at is null and session_id is null;
    if not found then
      raise exception 'The earlier deposit checkout is awaiting payment status or review.' using errcode='22023';
    end if;
  end if;
  insert into stripe_sandbox.checkouts(snapshot_id,phase,amount,expires_at)
    values(s.id,'deposit',s.deposit+s.protection,deadline) returning id into created;
  return created;
end;
$$;

create or replace function stripe_sandbox.apply_capture(attempt uuid, payment_intent text, charge text, cents integer, captured_currency text)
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
    perform set_config('request.jwt.claims',jsonb_build_object('sub',s.customer_id)::text,true);
    confirmed:=booking_engine.quote_accept_without_payment_gate(s.booking_id,s.quote_id);
    disposition:=case when confirmed is not null then 'accepted' else 'refund_due' end;
  elsif c.phase='deposit' and r.status='confirmed' and exists (
      select from public.booking_events e where e.request_id=s.booking_id
        and e.quote_id=s.quote_id and e.kind='accepted'
    )
    and not trust_ops.financial_hold(s.booking_id)
    and not exists (select from public.businesses where id=r.business_id and status='suspended') then
    disposition:='accepted';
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
