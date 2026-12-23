-- The structured cancellation rule is frozen with each offered quote. Older
-- agreements have no inferred cutoff and always require review.
create table group_pay.policies (
  quote_id uuid primary key references group_ops.quotes,
  full_refund_before timestamptz,
  policy_version text not null check(policy_version in ('legacy_review','pilot_24h')),
  accepted_terms text not null,
  created_at timestamptz not null default clock_timestamp()
);
insert into group_pay.policies(quote_id,full_refund_before,policy_version,accepted_terms)
select id,null,'legacy_review',terms from group_ops.quotes;
create function group_pay.freeze_policy() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into group_pay.policies(quote_id,full_refund_before,policy_version,accepted_terms)
    values(new.id,new.starts_at-interval '24 hours','pilot_24h',new.terms);
  return new;
end $$;

-- Direct-client off-platform balance settlement is a two-party attestation,
-- never a Stripe charge, transfer source, or substitute for marketplace funds.
create table group_pay.external_balances (
  event_id uuid not null references group_ops.events,
  guest_id uuid not null references group_ops.guests,
  quote_id uuid not null references group_ops.quotes,
  cents integer not null check(cents>0),
  reported_by uuid not null references auth.users,
  confirmed_by uuid references auth.users,
  status text not null check(status in ('reported','confirmed','contested')),
  reported_at timestamptz not null default clock_timestamp(),
  confirmed_at timestamptz,
  primary key(event_id,guest_id,quote_id)
);
alter table group_pay.external_balances enable row level security;
revoke all on group_pay.external_balances from public,anon,authenticated,service_role;
grant select on group_pay.external_balances to beauty_sandbox_worker;
create policy e2_worker on group_pay.external_balances for select to beauty_sandbox_worker using(true);

create function group_pay.record_external(wanted uuid, place uuid, action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; q group_ops.quotes; p group_pay.plans; due integer; existing group_pay.external_balances;
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into q from group_ops.quotes where id=e.accepted_quote;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  if q.id is null or q.acquisition_source<>'direct' or p.state<>'confirmed' or e.status not in ('confirmed','completed')
    or exists(select from group_pay.marketplace_evidence m where m.event_id=wanted and m.qualified and not m.disputed)
    or not exists(select from group_pay.completions c where c.event_id=wanted and c.guest_id=place)
    or not exists(select from group_ops.quote_items i where i.quote_id=q.id and i.guest_id=place) then
    raise exception 'External balance is unavailable for this place.' using errcode='42501';
  end if;
  select * into existing from group_pay.external_balances where event_id=wanted and guest_id=place and quote_id=q.id for update;
  if action='report' and exists(select from public.businesses b where b.id=e.business_id and b.owner_id=actor) then
    if existing.event_id is not null or exists(select from group_pay.checkouts ck join group_pay.checkout_lines l on l.checkout_id=ck.id
      where ck.event_id=wanted and ck.phase='balance' and ck.state in ('creating','open') and l.guest_id=place) then
      raise exception 'This final balance already has a payment attempt or report.' using errcode='22023';
    end if;
    select greatest(o.cents-group_pay.paid(wanted,place,'balance'),0) into due from group_pay.obligations o
      where o.quote_id=q.id and o.guest_id=place and o.phase='balance';
    if due is null or due<50 then raise exception 'No external balance is due.' using errcode='22023'; end if;
    insert into group_pay.external_balances(event_id,guest_id,quote_id,cents,reported_by,status)
      values(wanted,place,q.id,due,actor,'reported');
  elsif action='confirm' and actor=e.organizer_id and existing.status='reported' then
    update group_pay.external_balances set status='confirmed',confirmed_by=actor,confirmed_at=clock_timestamp()
      where event_id=wanted and guest_id=place and quote_id=q.id;
  elsif action='contest' and actor=e.organizer_id and existing.status='reported' then
    update group_pay.external_balances set status='contested',confirmed_by=actor,confirmed_at=clock_timestamp()
      where event_id=wanted and guest_id=place and quote_id=q.id;
  else
    raise exception 'External balance action is unavailable.' using errcode='42501';
  end if;
  return jsonb_build_object('status',(select status from group_pay.external_balances where event_id=wanted and guest_id=place and quote_id=q.id));
end $$;
revoke execute on function group_pay.record_external(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function group_pay.record_external(uuid,uuid,text) to authenticated;
create function public.group_payment_external(wanted uuid,place uuid,action text) returns jsonb language sql set search_path='' as $$
  select group_pay.record_external(wanted,place,action)
$$;
revoke execute on function public.group_payment_external(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.group_payment_external(uuid,uuid,text) to authenticated;
create trigger group_payment_policy_snapshot after insert on group_ops.quotes
for each row execute function group_pay.freeze_policy();
create trigger group_payment_policy_immutable before update or delete on group_pay.policies
for each row execute function group_ops.immutable();

create table group_pay.cancellation_cases (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references group_ops.events,
  guest_id uuid references group_ops.guests,
  policy_quote uuid not null references group_ops.quotes,
  actor_id uuid references auth.users,
  outcome text not null check(outcome in ('stylist_full_refund','customer_timely_full_refund','customer_late_review','guest_timely_refund','guest_late_review','guest_revision_review','event_legacy_review')),
  status text not null check(status in ('refund_queued','pending_human_review','resolved')),
  deposit_cents integer not null check(deposit_cents>=0),
  fee_cents integer not null check(fee_cents>=0),
  occurred_at timestamptz not null,
  cutoff_at timestamptz,
  decision_actor uuid references auth.users,
  decision_at timestamptz,
  decision_note text,
  created_at timestamptz not null default clock_timestamp(),
  unique(event_id,guest_id,policy_quote,outcome)
);
create unique index group_event_cancel_once on group_pay.cancellation_cases(event_id) where guest_id is null;
alter table group_pay.policies enable row level security;
alter table group_pay.cancellation_cases enable row level security;
revoke all on group_pay.policies,group_pay.cancellation_cases from public,anon,authenticated,service_role;
grant select on group_pay.policies,group_pay.cancellation_cases to beauty_sandbox_worker;
grant insert,update on group_pay.cancellation_cases to beauty_sandbox_worker;
create policy e2_worker on group_pay.policies for select to beauty_sandbox_worker using(true);
create policy e2_worker on group_pay.cancellation_cases for all to beauty_sandbox_worker using(true) with check(true);

create or replace function group_pay.queue_adjustments(wanted uuid) returns integer language plpgsql security definer set search_path='' as $$
declare e group_ops.events; line record; payment record; original group_pay.policies; guest group_ops.guests;
  target integer; remaining integer; refundable integer; queued integer:=0; why text; review_needed boolean;
  actor uuid:=booking_engine.actor(); event_outcome text; event_status text; event_paid integer; event_fee integer;
begin
  select * into e from group_ops.events where id=wanted for update;
  if e.id is null or e.accepted_quote is null then return 0; end if;
  if e.status='cancelled' and not exists(select from group_pay.cancellation_cases where event_id=wanted and guest_id is null) then
    select * into original from group_pay.policies where quote_id=e.accepted_quote;
    select coalesce(sum(a.cents),0)::integer into event_paid from group_pay.allocations a where a.event_id=wanted and a.phase<>'protection';
    select coalesce(sum(a.cents),0)::integer into event_fee from group_pay.allocations a where a.event_id=wanted and a.phase='protection';
    event_outcome:=case when exists(select from public.businesses where id=e.business_id and owner_id=actor)
      then 'stylist_full_refund'
      when actor=e.organizer_id and original.policy_version='pilot_24h' and clock_timestamp()<=original.full_refund_before
      then 'customer_timely_full_refund'
      when actor=e.organizer_id and original.policy_version='pilot_24h' then 'customer_late_review'
      else 'event_legacy_review' end;
    event_status:=case when event_outcome in ('stylist_full_refund','customer_timely_full_refund')
      then 'refund_queued' else 'pending_human_review' end;
    insert into group_pay.cancellation_cases(event_id,policy_quote,actor_id,outcome,status,deposit_cents,fee_cents,occurred_at,cutoff_at)
      values(wanted,e.accepted_quote,actor,event_outcome,event_status,event_paid,event_fee,clock_timestamp(),original.full_refund_before);
  end if;
  for line in select a.guest_id,a.phase,sum(a.cents)::integer as allocated
    from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
    where a.event_id=wanted and c.disposition='accepted'
    group by a.guest_id,a.phase order by a.guest_id nulls first,a.phase loop
    review_needed:=false;
    if e.status='cancelled' then
      select outcome into event_outcome from group_pay.cancellation_cases where event_id=wanted and guest_id is null;
      if event_outcome in ('stylist_full_refund','customer_timely_full_refund') then target:=0;
      else target:=line.allocated; end if;
    else
      target:=coalesce((select cents from group_pay.obligations where quote_id=e.accepted_quote
        and guest_id is not distinct from line.guest_id and phase=line.phase),0);
      if line.guest_id is not null and target<line.allocated then
        select * into guest from group_ops.guests where id=line.guest_id;
        if not exists(select from group_ops.quote_items where quote_id=e.accepted_quote and guest_id=line.guest_id) then
          select pol.* into original from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
            join group_pay.checkouts ck on ck.id=c.checkout_id join group_pay.policies pol on pol.quote_id=ck.quote_id
            where a.event_id=wanted and a.guest_id=line.guest_id order by c.recorded_at limit 1;
          event_outcome:=case when guest.cancellation_requested_at is not null and original.policy_version='pilot_24h'
            and guest.cancellation_requested_at<=original.full_refund_before then 'guest_timely_refund'
            when guest.cancellation_requested_at is not null then 'guest_late_review'
            else 'guest_revision_review' end;
          review_needed:=event_outcome<>'guest_timely_refund';
          insert into group_pay.cancellation_cases(event_id,guest_id,policy_quote,actor_id,outcome,status,deposit_cents,fee_cents,occurred_at,cutoff_at)
            values(wanted,line.guest_id,original.quote_id,actor,event_outcome,
              case when review_needed then 'pending_human_review' else 'refund_queued' end,
              line.allocated,0,coalesce(guest.cancellation_requested_at,clock_timestamp()),original.full_refund_before)
            on conflict do nothing;
        end if;
      end if;
    end if;
    select greatest(line.allocated-target-coalesce(sum(j.cents),0),0)::integer into remaining
      from group_pay.refund_jobs j join group_pay.charges c on c.id=j.charge_id
      join group_pay.checkouts ck on ck.id=c.checkout_id
      where ck.event_id=wanted and j.guest_id is not distinct from line.guest_id and j.phase=line.phase;
    if remaining=0 then continue; end if;
    why:=case when e.status='cancelled' then 'event_cancelled' else 'approved_adjustment' end;
    for payment in select a.charge_id,a.cents,c.refunded_cents,c.disputed_cents,
      coalesce((select sum(j.cents) from group_pay.refund_jobs j where j.charge_id=a.charge_id
        and j.guest_id is not distinct from a.guest_id and j.phase=a.phase),0)::integer as prior,
      exists(select from group_pay.transfers t where t.charge_id=a.charge_id and t.guest_id=a.guest_id and t.provider_id is not null) as transferred
      from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
      where a.event_id=wanted and a.guest_id is not distinct from line.guest_id and a.phase=line.phase
      order by c.recorded_at desc,c.id desc loop
      refundable:=least(remaining,payment.cents-payment.prior);
      if refundable<=0 then continue; end if;
      insert into group_pay.refund_jobs(charge_id,cents,reason,source_quote,guest_id,phase,status)
        values(payment.charge_id,refundable,why,e.accepted_quote,line.guest_id,line.phase,
          case when review_needed or payment.transferred or payment.disputed_cents>0 or payment.refunded_cents>0 then 'review' else 'queued' end)
        on conflict do nothing;
      remaining:=remaining-refundable;
      queued:=queued+1;
      if remaining=0 then exit; end if;
    end loop;
    if remaining>0 then raise exception 'Adjustment cannot be allocated in exact cents.' using errcode='23514'; end if;
  end loop;
  return queued;
end $$;

create or replace function group_pay.paid(wanted uuid, place uuid, installment text) returns integer
language sql stable set search_path='' as $$
  select coalesce((select sum(a.cents)::integer from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
    where a.event_id=wanted and a.guest_id is not distinct from place and a.phase=installment and c.disposition='accepted'),0)
  - coalesce((select sum(j.cents)::integer from group_pay.refund_jobs j join group_pay.charges c on c.id=j.charge_id
    join group_pay.checkouts ck on ck.id=c.checkout_id join group_pay.refunds r on r.id=j.provider_id
    where ck.event_id=wanted and j.guest_id is not distinct from place and j.phase=installment and r.status='succeeded'),0)
  + case when installment='balance' then coalesce((select sum(x.cents)::integer from group_pay.external_balances x
    where x.event_id=wanted and x.guest_id=place and x.status='confirmed'),0) else 0 end;
$$;

create or replace function group_pay.read(wanted uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans; q group_ops.quotes;
  role_name text; own_guest uuid;
begin
  select * into e from group_ops.events where id=wanted;
  role_name:=group_ops.role_for(e,actor);
  if role_name is null then return null; end if;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  select * into q from group_ops.quotes where id=e.accepted_quote;
  if role_name='guest' then select id into own_guest from group_ops.guests where event_id=wanted and guest_user=actor; end if;
  return jsonb_build_object('mode',p.mode,'state',p.state,'deadline',p.deadline,
    'recoveryUntil',q.ends_at+interval '7 days',
    'externalAllowed',q.acquisition_source='direct' and not exists(select from group_pay.marketplace_evidence m
      where m.event_id=wanted and m.qualified and not m.disputed),
    'policy', (select jsonb_build_object('version',pol.policy_version,'fullRefundBefore',pol.full_refund_before)
      from group_pay.policies pol where pol.quote_id=e.accepted_quote),
    'fee',case when role_name='guest' then null else (select cents from group_pay.obligations where quote_id=p.quote_id and phase='protection') end,
    'feePaid',case when role_name='guest' then null else group_pay.paid(wanted,null,'protection') end,
    'cases',coalesce((select jsonb_agg(jsonb_build_object('guest',c.guest_id,'outcome',c.outcome,'status',c.status,
      'deposit',c.deposit_cents,'fee',case when role_name='guest' then null else c.fee_cents end) order by c.created_at)
      from group_pay.cancellation_cases c where c.event_id=wanted and (role_name<>'guest' or c.guest_id=own_guest)),'[]'::jsonb),
    'guests',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,
      'deposit',o.cents,'depositPaid',group_pay.paid(wanted,g.id,'deposit'),
      'balance',(select cents from group_pay.obligations where quote_id=p.quote_id and guest_id=g.id and phase='balance'),
      'balancePaid',group_pay.paid(wanted,g.id,'balance'),
      'externalPaid',coalesce((select sum(x.cents) from group_pay.external_balances x
        where x.event_id=wanted and x.guest_id=g.id and x.status='confirmed'),0),
      'externalStatus',(select x.status from group_pay.external_balances x where x.event_id=wanted
        and x.guest_id=g.id and x.quote_id=p.quote_id),
      'dueAt',(select c.completed_at from group_pay.completions c where c.event_id=wanted and c.guest_id=g.id),
      'completed',exists(select from group_pay.completions where event_id=wanted and guest_id=g.id),
      'covered',exists(select from group_pay.coverage where event_id=wanted and guest_id=g.id and revoked_at is null)) order by i.position)
      from group_ops.quote_items i join group_ops.guests g on g.id=i.guest_id
      join group_pay.obligations o on o.quote_id=i.quote_id and o.guest_id=i.guest_id and o.phase='deposit'
      where i.quote_id=p.quote_id and (role_name<>'guest' or g.id=own_guest)),'[]'::jsonb));
end $$;
