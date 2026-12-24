-- Hosted payment journey repair. The Next.js server uses the restricted worker
-- connection for association and recovery; browser clients never receive seller
-- table access or a mutable readiness RPC.
do $$
begin
  if to_regprocedure('public.stripe_sandbox_register_seller(text)') is not null then
    revoke execute on function public.stripe_sandbox_register_seller(text) from authenticated;
  end if;
  if to_regprocedure('public.stripe_sandbox_set_seller_status(text,boolean,text)') is not null then
    revoke execute on function public.stripe_sandbox_set_seller_status(text,boolean,text) from authenticated;
  end if;
end;
$$;

grant insert on stripe_sandbox.sellers to beauty_sandbox_worker;
grant update (account_id,active,standard_after,paused_reason) on stripe_sandbox.sellers to beauty_sandbox_worker;

create or replace function stripe_sandbox.recover_confirmed_checkout(actor uuid, wanted uuid, wanted_quote uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.booking_requests; q public.booking_quotes; s stripe_sandbox.snapshots;
  existing stripe_sandbox.checkouts; deadline timestamptz; created uuid; total integer;
begin
  select * into r from public.booking_requests where id=wanted for update;
  if r.id is null or r.customer_id<>actor or r.status<>'confirmed' or r.active_quote_id is distinct from wanted_quote
     or not exists (select from auth.users where id=actor and email_confirmed_at is not null and not is_anonymous)
     or not exists (select from stripe_sandbox.sellers where business_id=r.business_id and active and paused_reason is null)
     or exists (select from public.businesses where id=r.business_id and status='suspended') then
    raise exception 'This confirmed booking is not eligible for sandbox payment recovery.' using errcode='42501';
  end if;
  select * into q from public.booking_quotes where id=wanted_quote and request_id=wanted;
  if q.id is null then raise exception 'The accepted quote is unavailable.' using errcode='22023'; end if;
  select s1.* into s from stripe_sandbox.snapshots s1 where s1.booking_id=wanted and s1.quote_id=wanted_quote;
  deadline:=clock_timestamp()+interval '31 minutes';
  if s.id is null then
    total:=case when q.total_cents between 5001 and 5049 then q.total_cents-50 else least(5000,q.total_cents) end;
    insert into stripe_sandbox.snapshots (booking_id,quote_id,business_id,customer_id,hold_expires_at,labor,materials,deposit,protection,cancellation_terms)
      values (wanted,q.id,r.business_id,actor,deadline,q.labor_cents,q.materials_cents,total,299,
        'Sandbox recovery for an already-confirmed test booking. No live funds are collected.') returning * into s;
  end if;
  select * into existing from stripe_sandbox.checkouts where snapshot_id=s.id and phase='deposit' and status<>'expired';
  if existing.id is not null then return existing.id; end if;
  insert into stripe_sandbox.checkouts(snapshot_id,phase,amount,expires_at)
    values(s.id,'deposit',s.deposit+s.protection,coalesce(s.hold_expires_at,deadline)) returning id into created;
  return created;
end;
$$;
revoke all on function stripe_sandbox.recover_confirmed_checkout(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function stripe_sandbox.recover_confirmed_checkout(uuid,uuid,uuid) to beauty_sandbox_worker;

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
  elsif c.phase='deposit' and r.status='confirmed' and r.active_quote_id=s.quote_id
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
revoke all on function stripe_sandbox.apply_capture(uuid,text,text,integer,text) from public,anon,authenticated,service_role;
grant execute on function stripe_sandbox.apply_capture(uuid,text,text,integer,text) to beauty_sandbox_worker;
