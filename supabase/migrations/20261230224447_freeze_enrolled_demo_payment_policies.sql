CREATE OR REPLACE FUNCTION booking_engine.freeze_v1_terms()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.booking_requests; q public.booking_quotes; terms jsonb; notice integer; accepted timestamptz:=clock_timestamp();
begin
  if tg_op='UPDATE' and new.active_quote_id is not distinct from old.active_quote_id then return new; end if;
  select * into r from public.booking_requests where id=new.id;
  if not booking_engine.v1_pilot(r.business_id) and not exists (
    select from favored_legal.hosted_sandbox_businesses demo
    join public.businesses b on b.id=demo.business_id and b.is_demo
    join stripe_sandbox.merchant_enrollments e on e.business_id=b.id
    join stripe_sandbox.merchant_accounts m on m.business_id=e.business_id and m.account_id=e.account_id
    where b.id=r.business_id
  ) then return new; end if;
  select * into q from public.booking_quotes where id=new.active_quote_id;
  select policy into terms from booking_engine.quote_guidance where quote_id=q.id;
  notice:=coalesce((terms->>'cancellation_hours')::integer,48);
  if notice not in (12,24,48,72,168)
    or q.cancellation_terms ~* '(non.?refundable|no refunds|all deposits (are )?final)'
    or coalesce(terms->>'refund_conditions','') ~* '(non.?refundable|no refunds|all deposits (are )?final)'
    or terms ? 'reschedule_fee_cents' then
    raise exception 'The existing stylist policy needs review before accepting new appointments.' using errcode='22023';
  end if;
  if coalesce((terms->>'late_fee_cents')::integer,0)>booking_engine.v1_late_fee(2500,q.labor_cents+q.materials_cents) then
    raise exception 'The disclosed late fee exceeds the allowed amount for this quote.' using errcode='22023';
  end if;
  insert into booking_engine.v1_terms values(q.id,new.id,accepted,new.starts_at,notice,
    booking_engine.v1_deadline(new.starts_at,accepted,notice),coalesce((terms->>'late_minutes')::integer,0),
    q.labor_cents+q.materials_cents,coalesce((terms->>'deposit_forfeiture_cents')::integer,0),
    coalesce((terms->>'late_fee_cents')::integer,0),coalesce(terms,'{}'));
  return new;
end $function$;

CREATE OR REPLACE FUNCTION booking_engine.record_v1_cancellation(event_row public.booking_events)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare terms booking_engine.v1_terms; decision text; payment record; retained integer; actor_is_customer boolean; opened uuid; refund_due integer;
begin
  if event_row.kind not in ('cancelled','no_show') then return; end if;
  select t.* into terms from public.bookings b join booking_engine.v1_terms t on t.quote_id=b.active_quote_id
    where b.id=event_row.request_id;
  if terms.quote_id is null then return; end if;
  select customer_id=event_row.actor_id into actor_is_customer from public.booking_requests where id=event_row.request_id;
  decision:=case when event_row.kind='no_show' then 'confirmed_no_show'
    when not actor_is_customer then 'professional' when event_row.created_at<=terms.deadline then 'timely_customer' else 'late_customer' end;
  insert into booking_engine.v1_cancellations values(event_row.request_id,terms.quote_id,event_row.id,event_row.actor_id,event_row.created_at,decision)
    on conflict do nothing;
  if not found then return; end if;
  for payment in
    select c.id,s.customer_id as payer,r.merchant_account_id,
      greatest(0,c.gross-least(c.gross,s.protection)) as paid,least(c.gross,s.protection) as fee
    from stripe_sandbox.charges c join stripe_sandbox.checkouts k on k.id=c.checkout_id
    join stripe_sandbox.snapshots s on s.id=k.snapshot_id
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where c.booking_id=event_row.request_id and k.phase='deposit' and c.disposition='accepted' and r.architecture='direct_v1'
    order by c.id for update of c
  loop
    retained:=case when decision in ('late_customer','confirmed_no_show')
      then booking_engine.v1_forfeiture(terms.disclosed_forfeiture_cents,payment.paid,terms.principal_cents) else 0 end;
    insert into stripe_sandbox.v1_refund_obligations(booking_id,charge_id,payer_id,merchant_account_id,principal_paid,fee_paid,forfeited,principal_refund,fee_refund)
      values(event_row.request_id,payment.id,payment.payer,payment.merchant_account_id,payment.paid,payment.fee,retained,
        payment.paid-retained,case when decision in ('professional','timely_customer') then payment.fee else 0 end);
  end loop;
  select coalesce(sum(principal_refund+fee_refund),0) into refund_due from stripe_sandbox.v1_refund_obligations
    where booking_id=event_row.request_id;
  if refund_due>0 then
    insert into trust_ops.cases(id,booking_id,business_id,opened_by,kind)
      select gen_random_uuid(),r.id,r.business_id,event_row.actor_id,'refund' from public.booking_requests r where r.id=event_row.request_id
      on conflict do nothing returning id into opened;
    if opened is not null then
      insert into trust_ops.case_events(id,case_id,actor_id,actor_role,kind,body) values
        (gen_random_uuid(),opened,event_row.actor_id,'reporter','opened',
         'Review the V1 cancellation obligation of '||refund_due||' cents against the original merchant capture.');
    end if;
  end if;
  return;
end $function$;
revoke all on function booking_engine.record_v1_cancellation(public.booking_events) from public,anon,authenticated,service_role;

create or replace function booking_engine.v1_record_cancellation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform booking_engine.record_v1_cancellation(new);
  return new;
end $$;
