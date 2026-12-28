-- New participant refunds reserve one immutable original allocation and its exact fee share.
alter table group_pay.refund_jobs
  add column allocation_fee_cents integer check(allocation_fee_cents between 0 and 999 and allocation_fee_cents < cents),
  add column fee_refund_id text unique,
  add column fee_started_at timestamptz,
  add constraint direct_refund_allocation_context check(allocation_fee_cents is null or
    (finance_review_id is not null and guest_id is not null and phase='deposit' and source_quote is not null)),
  add constraint direct_fee_refund_context check(fee_refund_id is null or allocation_fee_cents>0);
grant update(fee_refund_id,fee_started_at) on group_pay.refund_jobs to beauty_sandbox_worker;
drop index group_pay.one_direct_group_refund_per_charge;
create unique index one_direct_group_refund_per_charge on group_pay.refund_jobs(charge_id)
  where finance_review_id is not null and allocation_fee_cents is null;
create unique index one_direct_group_refund_per_place on group_pay.refund_jobs(charge_id,guest_id)
  where allocation_fee_cents is not null;

create or replace function group_pay.direct_refund_approved(wanted uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select from group_pay.refund_jobs j join platform_ops.finance_reviews review on review.id=j.finance_review_id
    join group_pay.charges c on c.id=j.charge_id join group_pay.checkouts k on k.id=c.checkout_id
    join group_ops.quotes q on q.id=k.quote_id
    where j.id=wanted and q.merchant_account_id is not null and review.status='approved'
      and review.decision_by is not null and review.decision_by<>review.requested_by
      and review.subject_kind='group_refund' and review.event_id=k.event_id and review.requested_cents=j.cents
      and ((j.allocation_fee_cents is null and review.subject_id=c.id) or
        (j.allocation_fee_cents is not null and review.subject_id=j.id::text and k.quote_id=j.source_quote
          and exists(select from group_pay.allocations a where a.charge_id=c.id and a.event_id=k.event_id
            and a.guest_id=j.guest_id and a.phase=j.phase and a.payer_id=k.payer_id
            and a.booking_fee_cents=j.allocation_fee_cents and a.cents+a.booking_fee_cents=j.cents)
          and not exists(select from group_pay.refund_jobs other where other.charge_id=c.id
            and other.id<>j.id and other.allocation_fee_cents is null)))
  );
$$;

alter function group_pay.request_direct_refunds(uuid,uuid) rename to request_direct_whole_refund;

create function group_pay.request_direct_refunds(wanted uuid, place uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; pol group_pay.policies;
  line record; principal integer:=0; fee integer:=0; timely boolean; review uuid; job uuid; case_state text;
begin
  if place is null then
    perform group_pay.request_direct_whole_refund(wanted,null);
    return;
  end if;
  select * into e from group_ops.events where id=wanted for update;
  if not exists(select from group_ops.quotes where id=e.accepted_quote and merchant_account_id is not null) then return; end if;
  if exists(select from group_pay.cancellation_cases where event_id=wanted and guest_id=place) then return; end if;
  select * into pol from group_pay.policies where quote_id=e.accepted_quote;
  timely:=coalesce(pol.policy_version='pilot_24h' and clock_timestamp()<=pol.full_refund_before,false);
  case_state:='pending_human_review';
  for line in
    select a.*,k.quote_id from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
    join group_pay.checkouts k on k.id=c.checkout_id join group_ops.quotes q on q.id=k.quote_id
    where a.event_id=wanted and a.guest_id=place and a.phase='deposit' and a.payer_id=k.payer_id
      and c.disposition='accepted' and c.disputed_cents=0 and q.merchant_account_id is not null
      and not exists(select from group_pay.completions where event_id=wanted and guest_id=place)
    order by a.charge_id for update of c
  loop
    principal:=principal+line.cents;
    fee:=fee+line.booking_fee_cents;
    if not timely or exists(select from group_pay.refund_jobs j where j.charge_id=line.charge_id
      and (j.allocation_fee_cents is null or j.guest_id=place)) then continue; end if;
    job:=gen_random_uuid();
    insert into platform_ops.finance_reviews(event_id,subject_kind,subject_id,requested_by,requested_cents,reason)
      values(wanted,'group_refund',job::text,actor,line.cents+line.booking_fee_cents,
        'Verify this place cancellation and the captured principal and booking fee allocation.')
      returning id into review;
    insert into platform_ops.finance_review_events(review_id,actor_id,action,note)
      values(review,actor,'submitted','Refund requested for one original deposit allocation.');
    insert into group_pay.refund_jobs(id,charge_id,cents,reason,source_quote,guest_id,phase,finance_review_id,allocation_fee_cents)
      values(job,line.charge_id,line.cents+line.booking_fee_cents,'approved_adjustment',line.quote_id,place,'deposit',review,line.booking_fee_cents);
  end loop;
  insert into group_pay.cancellation_cases(event_id,guest_id,policy_quote,actor_id,outcome,status,deposit_cents,fee_cents,occurred_at,cutoff_at)
    values(wanted,place,e.accepted_quote,actor,case when timely then 'guest_timely_refund' else 'guest_late_review' end,
      case_state,principal,fee,clock_timestamp(),pol.full_refund_before);
end $$;
revoke execute on function group_pay.request_direct_refunds(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function group_pay.direct_cancellation_status(item group_pay.cancellation_cases) returns text
language sql stable set search_path='' as $$
  select case when count(*)=0 then item.status
    when bool_or(j.status='review' or r.status in ('failed','canceled') or review.status='rejected') then 'refund_needs_review'
    when bool_and(coalesce(r.status='succeeded',false)) then case
      when bool_or(coalesce(j.allocation_fee_cents,0)>0 and j.fee_refund_id is null) then 'fee_reversal_pending'
      when sum(j.cents)=item.deposit_cents+item.fee_cents then 'refunded' else 'refund_needs_review' end
    when bool_or(r.status in ('pending','requires_action')) then 'refund_pending'
    when bool_or(j.status='queued' and review.status='approved' and review.requested_by<>review.decision_by) then 'awaiting_merchant_funding'
    when bool_or(j.status='submitted' and r.id is null) then 'refund_submitted'
    else item.status end
  from group_pay.refund_jobs j join platform_ops.finance_reviews review on review.id=j.finance_review_id
  left join group_pay.refunds r on r.id=j.provider_id
  where review.event_id=item.event_id and j.source_quote=item.policy_quote
    and j.guest_id is not distinct from item.guest_id;
$$;

create or replace function group_pay.paid(wanted uuid, place uuid, installment text) returns integer
language sql stable set search_path='' as $$
  select coalesce((select sum(a.cents)::integer from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
    where a.event_id=wanted and a.guest_id is not distinct from place and a.phase=installment and c.disposition='accepted'),0)
  - coalesce((select sum(j.cents-coalesce(j.allocation_fee_cents,0))::integer
    from group_pay.refund_jobs j join group_pay.charges c on c.id=j.charge_id
    join group_pay.checkouts ck on ck.id=c.checkout_id join group_pay.refunds r on r.id=j.provider_id
    where ck.event_id=wanted and j.guest_id is not distinct from place and j.phase=installment and r.status='succeeded'),0)
  + case when installment='balance' then coalesce((select sum(x.cents)::integer from group_pay.external_balances x
    where x.event_id=wanted and x.guest_id=place and x.status='confirmed'),0) else 0 end;
$$;

create or replace function group_pay.fee_paid(wanted uuid, place uuid) returns integer
language sql stable set search_path='' as $$
  select coalesce(sum(a.booking_fee_cents),0)::integer - coalesce(sum(j.allocation_fee_cents)
      filter(where j.fee_refund_id is not null),0)::integer
  from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
  left join group_pay.refund_jobs j on j.charge_id=a.charge_id and j.guest_id=a.guest_id and j.phase=a.phase
    and j.allocation_fee_cents is not null
  where a.event_id=wanted and a.guest_id=place and c.disposition='accepted';
$$;

create function public.group_cancel_represented_place(wanted uuid, place uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; g group_ops.guests;
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into g from group_ops.guests where id=place and event_id=wanted for update;
  if actor is null or e.organizer_id is distinct from actor or g.id is null or g.guest_user is not null
    or e.status not in ('provisional','confirmed') or not exists(
      select from group_pay.representatives where event_id=wanted and guest_id=place and actor_id=actor)
    or not exists(select from group_ops.quotes where id=e.accepted_quote and merchant_account_id is not null)
    or not exists(select from group_ops.quote_items where quote_id=e.accepted_quote and guest_id=place and starts_at>clock_timestamp())
    or exists(select from group_pay.completions where event_id=wanted and guest_id=place)
  then raise exception 'This participant cancellation is unavailable.' using errcode='42501'; end if;
  if g.cancellation_requested_at is not null then return true; end if;
  update group_ops.guests set requested=false,cancellation_requested_at=clock_timestamp() where id=place;
  perform group_ops.clear_offer(wanted);
  update group_ops.events set revision=revision+1 where id=wanted;
  return true;
end $$;
revoke execute on function public.group_cancel_represented_place(uuid,uuid) from public,anon,service_role;
grant execute on function public.group_cancel_represented_place(uuid,uuid) to authenticated;
