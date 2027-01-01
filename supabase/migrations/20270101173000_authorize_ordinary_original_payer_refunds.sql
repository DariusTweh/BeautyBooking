-- Audit a policy-authorized group refund with its frozen allocation and
-- cancellation, while retaining finance review records for exceptional cases.
alter table group_pay.refund_jobs
  add column policy_authorized boolean not null default false,
  add column last_error text,
  drop constraint direct_refund_allocation_context,
  add constraint direct_refund_allocation_context check (allocation_fee_cents is null or
    ((finance_review_id is not null or policy_authorized)
      and guest_id is not null and phase='deposit' and source_quote is not null)),
  add constraint group_policy_refund_context check (not policy_authorized or
    (finance_review_id is null and allocation_fee_cents is not null and reason='approved_adjustment'));

create or replace function group_pay.v1_cancel_place(wanted uuid, place uuid, professional_cancel boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; agreement group_pay.v1_place_terms;
  line record; paid integer; retain integer; held integer; principal integer; fee integer; reserved uuid; review uuid;
  submitted timestamptz; full_return boolean; total_principal integer:=0; total_fee integer:=0;
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into agreement from group_pay.v1_place_terms where quote_id=e.accepted_quote and guest_id=place;
  if agreement.quote_id is null then return false; end if;
  if exists(select from group_pay.cancellation_cases where event_id=wanted and guest_id=place) then return true; end if;
  select coalesce(g.cancellation_requested_at,clock_timestamp()) into submitted from group_ops.guests g where g.id=place and g.event_id=wanted;
  full_return:=professional_cancel or submitted<=agreement.deadline;
  select coalesce(sum(a.cents),0) into paid from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
    where a.event_id=wanted and a.guest_id=place and a.phase='deposit' and c.disposition='accepted';
  retain:=case when full_return then 0 else booking_engine.v1_forfeiture(agreement.forfeiture_cents,paid,agreement.principal_cents) end;
  for line in
    select a.*,k.quote_id,c.disputed_cents,q.merchant_account_id
    from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id join group_pay.checkouts k on k.id=c.checkout_id
    join group_ops.quotes q on q.id=k.quote_id
    where a.event_id=wanted and a.guest_id=place and a.phase='deposit' and a.payer_id=k.payer_id and c.disposition='accepted'
      and not exists(select from group_pay.completions where event_id=wanted and guest_id=place)
    order by a.charge_id for update of c
  loop
    held:=least(line.cents,retain); retain:=retain-held;
    principal:=line.cents-held; fee:=case when full_return then line.booking_fee_cents else 0 end;
    total_principal:=total_principal+principal; total_fee:=total_fee+fee;
    if principal+fee=0 or line.disputed_cents>0 or exists(select from group_pay.refund_jobs j where j.charge_id=line.charge_id
      and (j.allocation_fee_cents is null or j.guest_id=place)) then continue; end if;
    reserved:=gen_random_uuid();
    review:=null;
    if not full_return or line.merchant_account_id is null then
      insert into platform_ops.finance_reviews(event_id,subject_kind,subject_id,requested_by,requested_cents,reason)
      values(wanted,'group_refund',reserved::text,actor,principal+fee,'Review the frozen V1 participant cancellation and original fee allocation.')
      returning id into review;
      insert into platform_ops.finance_review_events(review_id,actor_id,action,note)
      values(review,actor,'submitted','Reserved refund against the original payer allocation.');
    end if;
    insert into group_pay.refund_jobs(id,charge_id,cents,reason,source_quote,guest_id,phase,finance_review_id,allocation_fee_cents,policy_authorized)
      values(reserved,line.charge_id,principal+fee,'approved_adjustment',line.quote_id,place,'deposit',review,fee,full_return and line.merchant_account_id is not null);
    insert into group_pay.v1_place_refund_basis values(reserved,line.charge_id,place,line.payer_id,principal,fee);
  end loop;
  insert into group_pay.cancellation_cases(event_id,guest_id,policy_quote,actor_id,outcome,status,deposit_cents,fee_cents,occurred_at,cutoff_at)
    values(wanted,place,e.accepted_quote,actor,case when full_return then 'guest_timely_refund' else 'guest_late_review' end,
      case when full_return and exists(select from group_pay.refund_jobs j
      where j.guest_id=place and j.policy_authorized) then 'refund_queued' else 'pending_human_review' end,total_principal,total_fee,submitted,agreement.deadline);
  return true;
end $$;

create or replace function group_pay.direct_refund_approved(wanted uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select from group_pay.refund_jobs j left join platform_ops.finance_reviews review on review.id=j.finance_review_id
    join group_pay.charges c on c.id=j.charge_id join group_pay.checkouts k on k.id=c.checkout_id
    join group_ops.quotes q on q.id=k.quote_id
    left join group_pay.v1_place_refund_basis basis on basis.job_id=j.id
    where j.id=wanted and q.merchant_account_id is not null and (
        (review.status='approved' and review.decision_by is not null and review.decision_by<>review.requested_by
          and review.subject_kind='group_refund' and review.event_id=k.event_id and review.requested_cents=j.cents)
        or (j.policy_authorized and j.finance_review_id is null and basis.job_id=j.id
          and c.disposition='accepted' and exists (
            select from group_pay.cancellation_cases cc
            where cc.event_id=k.event_id and cc.guest_id=j.guest_id and cc.outcome='guest_timely_refund'
          ))
      )
      and ((j.allocation_fee_cents is null and review.subject_id=c.id) or
        (j.allocation_fee_cents is not null and (j.policy_authorized or review.subject_id=j.id::text) and k.quote_id=j.source_quote
          and exists(select from group_pay.allocations a where a.charge_id=c.id and a.event_id=k.event_id
            and a.guest_id=j.guest_id and a.phase=j.phase and a.payer_id=k.payer_id
            and (case when basis.job_id is null then
              a.booking_fee_cents=j.allocation_fee_cents and a.cents+a.booking_fee_cents=j.cents
              else basis.charge_id=a.charge_id and basis.guest_id=a.guest_id and basis.payer_id=a.payer_id
                and basis.fee_refund=j.allocation_fee_cents and basis.fee_refund<=a.booking_fee_cents
                and basis.principal_refund<=a.cents and basis.principal_refund+basis.fee_refund=j.cents
                and (not j.policy_authorized or (basis.principal_refund=a.cents and basis.fee_refund=a.booking_fee_cents)) end))
          and not exists(select from group_pay.refund_jobs other where other.charge_id=c.id
            and other.id<>j.id and other.allocation_fee_cents is null)))
  );
$$;

create or replace function group_pay.direct_cancellation_status(item group_pay.cancellation_cases) returns text
language sql stable set search_path='' as $$
  select case when count(*)=0 then item.status
    when bool_or(j.status='review' or r.status in ('failed','canceled') or review.status='rejected') then 'refund_needs_review'
    when bool_and(coalesce(r.status='succeeded',false)) then case
      when bool_or(coalesce(j.allocation_fee_cents,0)>0 and j.fee_refund_id is null) then 'fee_reversal_pending'
      when sum(j.cents)=item.deposit_cents+item.fee_cents then 'refunded' else 'refund_needs_review' end
    when bool_or(r.status in ('pending','requires_action')) then 'refund_pending'
    when bool_or(j.last_error='SandboxMerchantRefundUnfunded') then 'awaiting_merchant_funding'
    when bool_or(j.status='queued' and group_pay.direct_refund_approved(j.id)) then 'refund_queued'
    when bool_or(j.status='submitted' and r.id is null) then 'refund_submitted'
    else item.status end
  from group_pay.refund_jobs j join group_pay.checkouts k on k.quote_id=j.source_quote and k.event_id=item.event_id
  join group_pay.charges c on c.id=j.charge_id and c.checkout_id=k.id
  left join platform_ops.finance_reviews review on review.id=j.finance_review_id
  left join group_pay.refunds r on r.id=j.provider_id
  where (review.event_id=item.event_id or j.policy_authorized)
    and (j.source_quote=item.policy_quote or j.policy_authorized)
    and j.guest_id is not distinct from item.guest_id;
$$;

create or replace function stripe_sandbox.direct_refund_authorized(wanted_job uuid, wanted_charge text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select from trust_ops.cases review join stripe_sandbox.jobs j on j.id=review.refund_job
    join stripe_sandbox.charges c on c.booking_id=review.booking_id and c.id=wanted_charge
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where j.id=wanted_job and j.operation='refund' and j.input->>'charge'=c.id and j.input->>'case'=review.id::text
      and j.input->>'reason'='human_case_refund' and review.kind in ('refund','dispute') and review.status='refund_queued'
      and review.outcome='refund_approved' and c.disposition='accepted' and r.architecture='direct_v1'
  ) or exists (
    select from stripe_sandbox.jobs j
    join stripe_sandbox.v1_refund_obligations o on o.charge_id=wanted_charge
    join booking_engine.v1_cancellations cancel on cancel.booking_id=o.booking_id
    join trust_ops.cases review on review.id::text=j.input->>'case' and review.booking_id=o.booking_id
    join stripe_sandbox.charges c on c.id=o.charge_id and c.booking_id=o.booking_id
    join stripe_sandbox.payment_routes r on r.booking_id=o.booking_id and r.merchant_account_id=o.merchant_account_id
    join stripe_sandbox.checkouts k on k.id=c.checkout_id
    join stripe_sandbox.snapshots s on s.id=k.snapshot_id and s.customer_id=o.payer_id
    where j.id=wanted_job and j.operation='refund' and j.input->>'reason'='policy_cancellation_refund'
      and j.operation_key='cancellation-refund:'||o.charge_id and j.input->>'charge'=o.charge_id
      and review.kind='refund' and review.status='refund_queued' and review.outcome='refund_approved'
      and cancel.reason in ('timely_customer','professional') and o.forfeited=0
      and c.disposition='accepted' and r.architecture='direct_v1'
      and (j.input->>'amount')::integer=o.principal_refund+o.fee_refund
      and (j.input#>>'{v1_basis,principal}')::integer=o.principal_refund
      and (j.input#>>'{v1_basis,fee}')::integer=o.fee_refund
      and (j.input#>>'{v1_basis,refunded_before}')::integer=0
      and (j.input#>>'{v1_basis,fee_before}')::integer=0
  ) or exists (
    select from stripe_sandbox.jobs j join stripe_sandbox.charges c on c.id=wanted_charge
    join stripe_sandbox.checkouts k on k.id=c.checkout_id
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where j.id=wanted_job and j.operation='refund' and j.operation_key='invoice-stale:'||c.id
      and j.input->>'charge'=c.id and j.input->>'reason'='stale_invoice_checkout'
      and (j.input->>'amount')::integer=c.gross and c.phase='balance' and c.invoice_settlement
      and c.disposition='refund_due' and k.invoice_revision is not null and r.architecture='direct_v1'
  );
$$;

-- Queue new, undisputed full returns atomically with the cancellation. An
-- incomplete provider ledger or an existing finance case stays in review.
create or replace function booking_engine.v1_record_cancellation() returns trigger
language plpgsql security definer set search_path='' as $$
declare item trust_ops.cases; obligation record; job uuid; first_job uuid;
begin
  perform booking_engine.record_v1_cancellation(new);
  if not exists(select from booking_engine.v1_cancellations cancel
    where cancel.event_id=new.id and cancel.reason in ('timely_customer','professional')) then
    return new;
  end if;
  select c.* into item from trust_ops.cases c
    join trust_ops.case_events ev on ev.case_id=c.id and ev.kind='opened'
    where c.booking_id=new.request_id and c.kind='refund' and c.status='open'
      and ev.created_at>=new.created_at and c.opened_by=new.actor_id
      and c.created_at>=new.created_at
    order by ev.created_at desc limit 1 for update of c;
  if item.id is null or exists (
    select from trust_ops.cases c where c.booking_id=item.booking_id and c.id<>item.id
      and trust_ops.case_is_financial(c.kind) and c.status<>'resolved'
  ) then return new; end if;

  if exists(select from stripe_sandbox.v1_refund_obligations o
    left join lateral stripe_sandbox.v1_refund_position(o.booking_id,o.charge_id) basis on true
    where o.booking_id=item.booking_id and o.principal_refund+o.fee_refund>0
      and (basis.state is distinct from 'ready' or basis.refunded_before<>0 or basis.fee_before<>0
        or exists(select from stripe_sandbox.jobs j where j.operation='refund' and j.input->>'charge'=o.charge_id))
  ) then return new; end if;
  for obligation in
    select o.charge_id,basis.* from stripe_sandbox.v1_refund_obligations o
    cross join lateral stripe_sandbox.v1_refund_position(o.booking_id,o.charge_id) basis
    where o.booking_id=item.booking_id and basis.state='ready' order by o.charge_id
  loop
    insert into stripe_sandbox.jobs(operation,operation_key,input)
    values('refund','cancellation-refund:'||obligation.charge_id,
      jsonb_build_object('charge',obligation.charge_id,'amount',obligation.principal_due+obligation.fee_due,
        'reason','policy_cancellation_refund','case',item.id,'v1_basis',jsonb_build_object(
          'principal',obligation.principal_due,'fee',obligation.fee_due,'refunded_before',0,
          'fee_before',0,'fee_ref',obligation.fee_ref)))
    returning id into job;
    first_job:=coalesce(first_job,job);
  end loop;
  if first_job is not null then
    update trust_ops.cases set status='refund_queued',outcome='refund_approved',refund_job=first_job where id=item.id;
    insert into trust_ops.audit(actor_id,action,subject,reason)
      values(new.actor_id,'case_v1_policy_refund',item.id::text,'Frozen cancellation policy authorized the full original-payer refund.');
  end if;
  return new;
end $$;

create or replace function trust_ops.case_state(c trust_ops.cases) returns text
language sql stable set search_path='' as $$
  select case
    when c.status='refund_queued' and exists (
      select from stripe_sandbox.jobs j left join stripe_sandbox.refunds f on f.job_id=j.id
      where (j.id=c.refund_job or (j.input->>'reason'='policy_cancellation_refund' and j.input->>'case'=c.id::text))
        and (j.status='review' or f.status in ('failed','canceled','review'))
    ) then 'refund_needs_review'
    when c.status='refund_queued' and exists(select from stripe_sandbox.refunds f where f.job_id=c.refund_job and f.status='succeeded')
      and not exists (
        select from stripe_sandbox.v1_refund_obligations o
        left join lateral stripe_sandbox.v1_refund_position(o.booking_id,o.charge_id) p on true
        where o.booking_id=c.booking_id and p.state is distinct from 'reconciled'
      ) then 'refunded'
    else c.status end;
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
    'direct',q.merchant_account_id is not null,'quoteId',q.id,
    'fee',case when role_name='guest' then null else q.protection_cents end,
    'feePaid',case when role_name='guest' then null when q.merchant_account_id is null then group_pay.paid(wanted,null,'protection')
      else (select coalesce(sum(group_pay.fee_paid(wanted,o.guest_id)),0) from group_pay.obligations o
        where o.quote_id=p.quote_id and o.phase='deposit') end,
    'receipts',coalesce((select jsonb_agg(jsonb_build_object('amount',c.cents,'phase',k.phase,
        'url',c.receipt_url,'refunded',c.refunded_cents,'refundStatus',(
          select case
                        when r.status in ('pending','requires_action') then 'pending'
            when r.status in ('failed','canceled') or j.status='review' or review.status='rejected' then 'review'
            when r.status='succeeded' then 'succeeded'
            when j.status='submitted' then 'submitted'
            when j.last_error='SandboxMerchantRefundUnfunded' then 'awaiting_funding'
            else 'requested' end
          from group_pay.refund_jobs j left join platform_ops.finance_reviews review on review.id=j.finance_review_id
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

create or replace function stripe_sandbox.v1_refund_notice() returns trigger
language plpgsql security definer set search_path='' as $$
declare charge_ref text; entry record; recipient uuid; lifecycle text;
begin
  charge_ref:=case tg_table_name when 'jobs' then to_jsonb(new)#>>'{input,charge}'
    when 'cases' then (select j.input->>'charge' from stripe_sandbox.jobs j where j.id=(to_jsonb(new)->>'refund_job')::uuid)
    when 'charges' then to_jsonb(new)->>'id' else to_jsonb(new)->>'charge_id' end;
  for entry in
    select c.id,c.opened_by,r.customer_id,b.owner_id,j.last_error,j.id job_id,
      trust_ops.case_state(c) as case_state,
      exists(select from stripe_sandbox.refunds f where f.job_id=j.id and f.status in ('pending','requires_action')) as pending
    from trust_ops.cases c join stripe_sandbox.jobs j on j.id=c.refund_job
      or (j.input->>'reason'='policy_cancellation_refund' and j.input->>'case'=c.id::text)
    join public.booking_requests r on r.id=c.booking_id join public.businesses b on b.id=r.business_id
    where j.input ? 'v1_basis' and j.input->>'charge'=charge_ref
  loop
    lifecycle:=case when entry.case_state='refunded' then 'confirmed'
      when entry.case_state='refund_needs_review' then 'review'
      when entry.pending then 'pending'
      when entry.last_error='SandboxMerchantRefundUnfunded' then 'shortfall'
      when tg_table_name='cases' then 'authorized'
      else null end;
    if lifecycle is null then continue; end if;
    for recipient in select distinct who from unnest(array[entry.opened_by,entry.customer_id,entry.owner_id]) who loop
      perform platform_ops.enqueue_notification(recipient,'email','payment_status',
        'v1:refund:'||entry.job_id||':'||lifecycle||':'||recipient,
        jsonb_build_object('purpose','individual_refund','state',lifecycle,'case',entry.id));
    end loop;
  end loop;
  return new;
end $$;
