-- Link cancellation obligations to the existing finance case and refund job ledger.
-- Prior refunds are reconciled by component. Ambiguous allocation stays in review.
create function stripe_sandbox.v1_refund_position(wanted uuid, charge_ref text)
returns table (principal_due integer, fee_due integer, refunded_before integer, fee_before integer, fee_ref text, state text)
language sql stable set search_path='' as $$
  with position as (
    select o.*,c.gross,c.external_refunded,
      f.id as application_fee_id,coalesce(f.refunded_cents,0) as fee_reversed,
      coalesce((select sum(r.amount)::integer from stripe_sandbox.refunds r
        where r.charge_id=c.id and r.status='succeeded'),0) as confirmed_refunds,
      exists(select from stripe_sandbox.refunds r where r.charge_id=c.id and r.status not in ('succeeded','failed','canceled')) as in_flight,
      exists(select from stripe_sandbox.disputes d where d.charge_id=c.id and d.status not in ('won','warning_closed')) as disputed
    from stripe_sandbox.v1_refund_obligations o join stripe_sandbox.charges c on c.id=o.charge_id
    join stripe_sandbox.payment_routes route on route.booking_id=c.booking_id and route.architecture='direct_v1'
      and route.merchant_account_id=o.merchant_account_id
    join stripe_sandbox.checkouts k on k.id=c.checkout_id
    join stripe_sandbox.snapshots snapshot on snapshot.id=k.snapshot_id and snapshot.customer_id=o.payer_id
    left join stripe_sandbox.application_fees f on f.charge_id=c.id and f.merchant_account_id=o.merchant_account_id
    where o.booking_id=wanted and o.charge_id=charge_ref and c.booking_id=o.booking_id and c.disposition='accepted'
  ), remaining as (
    select *,greatest(0,principal_refund-greatest(0,confirmed_refunds-fee_reversed)) as principal_left,
      greatest(0,fee_refund-fee_reversed) as fee_left
    from position
  )
  select principal_left,fee_left,confirmed_refunds,fee_reversed,application_fee_id,
    case when disputed then 'disputed'
      when in_flight then 'pending'
      when confirmed_refunds<>external_refunded or fee_reversed>confirmed_refunds
        or (confirmed_refunds>0 and fee_paid>0 and application_fee_id is null) then 'reconcile_prior'
      when principal_left+fee_left=0 then 'reconciled'
      when principal_left+fee_left>gross-confirmed_refunds then 'review'
      when fee_left>0 and (application_fee_id is null or confirmed_refunds<>0 or principal_left+fee_left<>gross) then 'review_fee'
      else 'ready' end
  from remaining;
$$;
revoke all on function stripe_sandbox.v1_refund_position(uuid,text) from public,anon,authenticated,service_role;

create function public.favored_v1_refund(wanted uuid, charge_ref text default null, operation uuid default null, reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); item trust_ops.cases; basis record; job uuid; history trust_ops.case_events; approval_id uuid:=operation;
begin
  select * into item from trust_ops.cases where id=wanted and kind in ('refund','dispute');
  if item.id is null then raise exception 'Refund case unavailable.' using errcode='42501'; end if;
  if charge_ref is null then
    if not trust_ops.can_read_case(item,actor) and not trust_ops.has_role(actor,'finance')
       and not trust_ops.has_role(actor,'support') then
      raise exception 'Refund case unavailable.' using errcode='42501';
    end if;
    return (select coalesce(jsonb_agg(jsonb_build_object('charge',case when trust_ops.has_role(actor,'finance') and not trust_ops.can_read_case(item,actor) then o.charge_id end,'principal_due',p.principal_due,
      'fee_due',p.fee_due,'state',case
        when p.state not in ('ready','reconciled') then p.state
        when j.last_error='SandboxMerchantRefundUnfunded' then 'merchant_shortfall'
        when j.status='queued' then 'authorized'
        when j.status='review' or exists(select from stripe_sandbox.refunds f where f.job_id=j.id and f.status in ('failed','canceled')) then 'finance_review'
        when j.status='submitted' and p.state<>'reconciled' then 'submitted'
        else p.state end) order by o.charge_id),'[]')
      from stripe_sandbox.v1_refund_obligations o cross join lateral stripe_sandbox.v1_refund_position(item.booking_id,o.charge_id) p
      left join stripe_sandbox.jobs j on j.id=item.refund_job and j.input->>'charge'=o.charge_id
      where o.booking_id=item.booking_id);
  end if;
  if not trust_ops.has_role(actor,'finance') or trust_ops.can_read_case(item,actor) then
    raise exception 'Independent finance approval required.' using errcode='42501';
  end if;
  if approval_id is null then raise exception 'Approval reference required.' using errcode='22023'; end if;
  reason:=trust_ops.check_text(reason,2000);
  perform trust_ops.money_lock(item.booking_id);
  select * into item from trust_ops.cases where id=wanted for update;
  select * into history from trust_ops.case_events where id=approval_id;
  if history.id is not null then
    if history.case_id=item.id and history.actor_id=actor and history.kind='v1_refund'
      and history.body=reason and exists (
        select from stripe_sandbox.jobs where operation_key='v1-refund:'||approval_id and input->>'charge'=charge_ref) then
      return jsonb_build_object('case',item.id);
    end if;
    raise exception 'This operation was already used.' using errcode='22023';
  end if;
  perform 1 from stripe_sandbox.charges where id=charge_ref and booking_id=item.booking_id for update;
  select * into basis from stripe_sandbox.v1_refund_position(item.booking_id,charge_ref);
  if basis.state is distinct from 'ready'
    or exists(select from stripe_sandbox.jobs j where j.operation='refund' and j.input->>'charge'=charge_ref
         and not exists(select from stripe_sandbox.refunds p where p.job_id=j.id and p.status in ('succeeded','failed','canceled')))
    or (item.status not in ('open','review') and not exists (
      select from stripe_sandbox.refunds p where p.job_id=item.refund_job and p.status in ('succeeded','failed','canceled'))) then
    raise exception 'Reconcile any pending or ambiguous refund before approval.' using errcode='22023';
  end if;

  insert into stripe_sandbox.jobs(operation,operation_key,input) values('refund','v1-refund:'||approval_id,
    jsonb_build_object('charge',charge_ref,'amount',basis.principal_due+basis.fee_due,'reason','human_case_refund',
      'case',item.id,'v1_basis',jsonb_build_object('principal',basis.principal_due,'fee',basis.fee_due,
        'refunded_before',basis.refunded_before,'fee_before',basis.fee_before,'fee_ref',basis.fee_ref)))
    returning id into job;
  update trust_ops.cases set status='refund_queued',outcome='refund_approved',refund_job=job where id=item.id;
  insert into trust_ops.case_events values(approval_id,item.id,actor,'finance','v1_refund',reason,clock_timestamp());
  insert into trust_ops.audit(actor_id,action,subject,reason) values(actor,'case_v1_refund',item.id::text,reason);
  perform trust_ops.notify_case(item,approval_id,actor);
  return jsonb_build_object('case',item.id);
end $$;
revoke all on function public.favored_v1_refund(uuid,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_refund(uuid,text,uuid,text) to authenticated;

-- Prevent the generic finance action from accidentally approving a second,
-- differently allocated refund for a charge governed by a cancellation record.
create function stripe_sandbox.guard_v1_refund_job() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.operation='refund' and new.input->>'reason'='human_case_refund' and not new.input ? 'v1_basis'
    and exists(select from stripe_sandbox.v1_refund_obligations o where o.charge_id=new.input->>'charge') then
    raise exception 'Use the cancellation obligation to authorize this refund.' using errcode='22023';
  end if;
  return new;
end $$;
create trigger favored_guard_v1_refund_job before insert on stripe_sandbox.jobs
  for each row execute function stripe_sandbox.guard_v1_refund_job();
revoke all on function stripe_sandbox.guard_v1_refund_job() from public,anon,authenticated,service_role;

create or replace function trust_ops.case_state(c trust_ops.cases) returns text
language sql stable set search_path='' as $$
  select case
    when c.status='refund_queued' and (
      exists(select from stripe_sandbox.jobs j where j.id=c.refund_job and j.status='review')
      or exists(select from stripe_sandbox.refunds f where f.job_id=c.refund_job and f.status in ('failed','canceled','review'))
    ) then 'refund_needs_review'
    when c.status='refund_queued' and exists(select from stripe_sandbox.refunds f where f.job_id=c.refund_job and f.status='succeeded')
      and not exists (
        select from stripe_sandbox.v1_refund_obligations o
        left join lateral stripe_sandbox.v1_refund_position(o.booking_id,o.charge_id) p on true
        where o.booking_id=c.booking_id and p.state is distinct from 'reconciled'
      ) then 'refunded'
    else c.status end;
$$;

create or replace function trust_ops.financial_hold(wanted uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from trust_ops.cases c where c.booking_id=wanted and trust_ops.case_is_financial(c.kind)
    and c.status in ('open','review','refund_queued') and trust_ops.case_state(c)<>'refunded');
$$;

create function stripe_sandbox.v1_refund_notice() returns trigger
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
revoke all on function stripe_sandbox.v1_refund_notice() from public,anon,authenticated,service_role;
create trigger favored_v1_refund_provider_notice after insert or update on stripe_sandbox.refunds
  for each row execute function stripe_sandbox.v1_refund_notice();
create trigger favored_v1_refund_charge_notice after update of external_refunded on stripe_sandbox.charges
  for each row when (new.external_refunded is distinct from old.external_refunded) execute function stripe_sandbox.v1_refund_notice();
create trigger favored_v1_refund_fee_notice after insert or update of refunded_cents on stripe_sandbox.application_fees
  for each row execute function stripe_sandbox.v1_refund_notice();
create trigger favored_v1_refund_job_notice after update of last_error,status on stripe_sandbox.jobs
  for each row when (new.operation='refund') execute function stripe_sandbox.v1_refund_notice();
create trigger favored_v1_refund_authorized_notice after update of refund_job on trust_ops.cases
  for each row when (new.refund_job is distinct from old.refund_job) execute function stripe_sandbox.v1_refund_notice();
