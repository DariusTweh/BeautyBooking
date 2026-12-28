-- The original payer's charge is the only refund target. A finance review
-- approves the same cents the policy and captured allocations identified.
alter table group_pay.refund_jobs add column finance_review_id uuid references platform_ops.finance_reviews;
alter table group_pay.refund_jobs add column next_attempt_at timestamptz not null default clock_timestamp();
grant update(next_attempt_at) on group_pay.refund_jobs to beauty_sandbox_worker;
create unique index one_direct_group_refund_per_charge on group_pay.refund_jobs(charge_id) where finance_review_id is not null;

create function group_pay.direct_refund_approved(wanted uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select from group_pay.refund_jobs j join platform_ops.finance_reviews review on review.id=j.finance_review_id
    join group_pay.charges c on c.id=j.charge_id join group_pay.checkouts k on k.id=c.checkout_id
    join group_ops.quotes q on q.id=k.quote_id
    where j.id=wanted and q.merchant_account_id is not null and review.status='approved'
      and review.decision_by is not null and review.decision_by<>review.requested_by
      and review.subject_kind='group_refund' and review.subject_id=c.id
      and review.event_id=k.event_id and review.requested_cents=j.cents
  );
$$;
revoke execute on function group_pay.direct_refund_approved(uuid) from public,anon,authenticated,service_role;
grant execute on function group_pay.direct_refund_approved(uuid) to beauty_sandbox_worker;

create function group_pay.request_direct_refunds(wanted uuid, place uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; pol group_pay.policies;
  payment record; principal integer; fee integer; requested integer; allowed boolean; outcome text; review uuid;
begin
  select * into e from group_ops.events where id=wanted for update;
  if not exists(select from group_ops.quotes q where q.id=e.accepted_quote and q.merchant_account_id is not null) then return; end if;
  select * into pol from group_pay.policies where quote_id=e.accepted_quote;
  if place is null then
    if e.status<>'cancelled' or exists(select from group_pay.cancellation_cases where event_id=wanted and guest_id is null) then return; end if;
    if exists(select from public.businesses where id=e.business_id and owner_id=actor) then outcome:='stylist_full_refund';
    elsif pol.policy_version='pilot_24h' and clock_timestamp()<=pol.full_refund_before then outcome:='customer_timely_full_refund';
    elsif pol.policy_version='pilot_24h' then outcome:='customer_late_review';
    else outcome:='event_legacy_review'; end if;
    allowed:=outcome in ('stylist_full_refund','customer_timely_full_refund');
  else
    if not exists(select from group_ops.guests where id=place and event_id=wanted and cancellation_requested_at is not null)
      or exists(select from group_pay.cancellation_cases where event_id=wanted and guest_id=place) then return; end if;
    allowed:=pol.policy_version='pilot_24h' and clock_timestamp()<=pol.full_refund_before;
    outcome:=case when allowed then 'guest_timely_refund' else 'guest_late_review' end;
  end if;
  select coalesce(sum(a.cents),0)::int,coalesce(sum(a.booking_fee_cents),0)::int into principal,fee
    from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
    where a.event_id=wanted and c.disposition='accepted' and (place is null or a.guest_id=place)
      and not exists(select from group_pay.completions completed where completed.event_id=a.event_id and completed.guest_id=a.guest_id);
  insert into group_pay.cancellation_cases(event_id,guest_id,policy_quote,actor_id,outcome,status,deposit_cents,fee_cents,occurred_at,cutoff_at)
    values(wanted,place,e.accepted_quote,actor,outcome,'pending_human_review',principal,
      case when place is null then fee else 0 end,clock_timestamp(),pol.full_refund_before);
  if not allowed then return; end if;

  for payment in select c.id,c.cents as captured,k.phase,
      coalesce(sum(a.cents),0)::int as principal,coalesce(sum(a.booking_fee_cents),0)::int as fee
    from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
    join group_pay.checkouts k on k.id=c.checkout_id
    where a.event_id=wanted and c.disposition='accepted' and c.refunded_cents=0 and c.disputed_cents=0
      and (place is null or a.guest_id=place)
      and not exists(select from group_pay.completions done where done.event_id=wanted and done.guest_id=a.guest_id)
      and not exists(select from group_pay.refund_jobs j where j.charge_id=c.id)
    group by c.id,k.phase
  loop
    requested:=payment.principal+case when place is null then payment.fee else 0 end;
    -- A partially completed shared payment requires a separate fee decision.
    if requested<=0 or (place is null and requested<>payment.captured) then continue; end if;
    insert into platform_ops.finance_reviews(event_id,subject_kind,subject_id,requested_by,requested_cents,reason)
      values(wanted,'group_refund',payment.id,actor,requested,'Verify the accepted group cancellation and original payer allocation.')
      returning id into review;
    insert into platform_ops.finance_review_events(review_id,actor_id,action,note)
      values(review,actor,'submitted','Cancellation recorded against the accepted group policy.');
    insert into group_pay.refund_jobs(charge_id,cents,reason,source_quote,guest_id,phase,finance_review_id)
      values(payment.id,requested,case when place is null then 'event_cancelled' else 'approved_adjustment' end,
        e.accepted_quote,place,payment.phase,review);
  end loop;
end $$;

create function group_pay.direct_place_cancelled() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.cancellation_requested_at is null and new.cancellation_requested_at is not null then
    perform group_pay.request_direct_refunds(new.event_id,new.id);
  end if;
  return new;
end $$;
create trigger group_direct_place_cancellation after update of cancellation_requested_at on group_ops.guests
for each row execute function group_pay.direct_place_cancelled();

create or replace function group_pay.queue_event_adjustments() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.accepted_quote is distinct from old.accepted_quote or (new.status='cancelled' and old.status is distinct from 'cancelled') then
    if exists(select from group_ops.quotes q where q.id=new.accepted_quote and q.merchant_account_id is not null) then
      if new.status='cancelled' then perform group_pay.request_direct_refunds(new.id,null); end if;
    else
      perform group_pay.queue_adjustments(new.id);
      perform group_pay.refresh(new.id);
    end if;
  end if;
  return new;
end $$;
revoke execute on function group_pay.request_direct_refunds(uuid,uuid),group_pay.direct_place_cancelled() from public,anon,authenticated,service_role;

create function group_pay.direct_cancellation_status(item group_pay.cancellation_cases) returns text
language sql stable set search_path='' as $$
  select case when count(*)=0 then item.status
    when bool_or(j.status='review' or r.status in ('failed','canceled') or review.status='rejected') then 'refund_needs_review'
    when bool_and(coalesce(r.status='succeeded',false)) then
      case when sum(j.cents)=item.deposit_cents+item.fee_cents then 'refunded' else 'refund_needs_review' end
    when bool_or(r.status in ('pending','requires_action')) then 'refund_pending'
    when bool_or(j.status='queued' and review.status='approved' and review.requested_by<>review.decision_by) then 'awaiting_merchant_funding'
    when bool_or(j.status='submitted' and r.id is null) then 'refund_submitted'
    else item.status end
  from group_pay.refund_jobs j join platform_ops.finance_reviews review on review.id=j.finance_review_id
  left join group_pay.refunds r on r.id=j.provider_id
  where review.event_id=item.event_id and j.source_quote=item.policy_quote
    and j.guest_id is not distinct from item.guest_id;
$$;
revoke execute on function group_pay.direct_cancellation_status(group_pay.cancellation_cases) from public,anon,authenticated,service_role;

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
    'direct',q.merchant_account_id is not null,'quoteId',q.id,
    'fee',case when role_name='guest' then null else q.protection_cents end,
    'feePaid',case when role_name='guest' then null when q.merchant_account_id is null then group_pay.paid(wanted,null,'protection')
      else (select coalesce(sum(group_pay.fee_paid(wanted,o.guest_id)),0) from group_pay.obligations o
        where o.quote_id=p.quote_id and o.phase='deposit') end,
    'receipts',coalesce((select jsonb_agg(jsonb_build_object('amount',c.cents,'phase',k.phase,
        'url',c.receipt_url,'refunded',c.refunded_cents,'refundStatus',(
          select case
            when r.status='succeeded' then 'succeeded'
            when r.status in ('pending','requires_action') then 'pending'
            when r.status in ('failed','canceled') or j.status='review' or review.status='rejected' then 'review'
            when j.status='submitted' then 'submitted'
            when review.status='approved' and review.requested_by<>review.decision_by then 'awaiting_funding'
            else 'requested' end
          from group_pay.refund_jobs j join platform_ops.finance_reviews review on review.id=j.finance_review_id
          left join group_pay.refunds r on r.id=j.provider_id where j.charge_id=c.id
          order by j.created_at desc,j.id desc limit 1)) order by c.recorded_at)
      from group_pay.checkouts k join group_pay.charges c on c.checkout_id=k.id
      join group_ops.quotes original on original.id=k.quote_id
      where k.event_id=wanted and k.payer_id=actor and original.merchant_account_id is not null
        and c.disposition='accepted'),'[]'::jsonb),
    'cases',coalesce((select jsonb_agg(jsonb_build_object('guest',c.guest_id,'outcome',c.outcome,'status',case when q.merchant_account_id is null then c.status else group_pay.direct_cancellation_status(c) end,
      'deposit',c.deposit_cents,'fee',case when role_name='guest' then null else c.fee_cents end) order by c.created_at)
      from group_pay.cancellation_cases c where c.event_id=wanted and (role_name<>'guest' or c.guest_id=own_guest)),'[]'::jsonb),
    'guests',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,
      'deposit',o.cents,'depositPaid',group_pay.paid(wanted,g.id,'deposit'),
      'bookingFee',o.booking_fee_cents,'bookingFeePaid',group_pay.fee_paid(wanted,g.id),
      'accepted',exists(select from group_pay.quote_consents consent where consent.quote_id=q.id and consent.guest_id=g.id),
      'mayAttest',role_name='organizer' and g.guest_user is null and g.requested and not exists(
        select from group_ops.guest_links l where l.guest_id=g.id and l.revoked_at is null and l.expires_at>clock_timestamp()),
      'authority',(select r.authority from group_pay.representatives r where r.event_id=wanted and r.guest_id=g.id and r.actor_id=actor),
      'mayAccept',g.requested and (g.guest_user=actor or (g.guest_user is null and exists(
        select from group_pay.representatives r where r.event_id=wanted and r.guest_id=g.id and r.actor_id=actor))),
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

create function platform_ops.group_refund_notify() returns trigger
language plpgsql security definer set search_path='' as $$
declare payment group_pay.checkouts;
begin
  if tg_op='UPDATE' and new.status is not distinct from old.status then return new; end if;
  if new.status not in ('pending','requires_action','succeeded','failed','canceled') then return new; end if;
  select k.* into payment from group_pay.charges c join group_pay.checkouts k on k.id=c.checkout_id
    join group_ops.quotes q on q.id=k.quote_id where c.id=new.charge_id and q.merchant_account_id is not null;
  if payment.id is not null then
    perform platform_ops.enqueue_notification(payment.payer_id,'email','payment_status',
      'direct-group-refund:'||new.id||':'||new.status,
      jsonb_build_object('group_event_id',payment.event_id,'kind','group_refund_status','refund_status',new.status));
  end if;
  return new;
end $$;
create trigger notify_direct_group_refund after insert or update of status on group_pay.refunds
for each row execute function platform_ops.group_refund_notify();
revoke execute on function platform_ops.group_refund_notify() from public,anon,authenticated,service_role;
