-- Completion and loyalty acceptance hardening. Existing completion, invoice,
-- reward, treasury and notification tables remain authoritative.

alter table booking_engine.v1_completion
  add column if not exists service_performed_at timestamptz,
  add column if not exists completion_summary_sent_at timestamptz,
  add column if not exists finalized_by text check (finalized_by is null or finalized_by in ('customer','automatic'));

alter table platform_ops.welcome_reward_progress
  add column if not exists deposit_charge_id text,
  add column if not exists completion_recorded_at timestamptz,
  add column if not exists qualified_at timestamptz,
  add column if not exists invalidation_reason text;

create index if not exists welcome_reward_progress_customer_history
  on platform_ops.welcome_reward_progress(customer_id, checked_at desc);

create or replace function booking_engine.v1_completion_signal() returns trigger
language plpgsql security definer set search_path='' as $$
declare customer uuid; professional uuid;
begin
  if new.kind='completed' and exists(select from public.bookings b join booking_engine.v1_terms t
    on t.quote_id=b.active_quote_id where b.id=new.request_id) then
    insert into booking_engine.v1_completion(booking_id,reported_at,service_performed_at)
      values(new.request_id,new.created_at,new.created_at)
      on conflict(booking_id) do update set service_performed_at=coalesce(booking_engine.v1_completion.service_performed_at,excluded.service_performed_at);
    select r.customer_id,biz.owner_id into customer,professional
      from public.booking_requests r join public.businesses biz on biz.id=r.business_id where r.id=new.request_id;
    update booking_engine.v1_completion
      set completion_summary_sent_at=coalesce(completion_summary_sent_at,clock_timestamp())
      where booking_id=new.request_id;
    perform platform_ops.enqueue_notification(customer,'email','modification',
      'completion-summary:'||new.request_id||':customer',
      jsonb_build_object('booking_id',new.request_id,'kind','completion_summary',
        'message','Your professional marked the service performed. Review the final invoice and completion summary.'));
    perform platform_ops.enqueue_notification(professional,'email','modification',
      'completion-summary:'||new.request_id||':professional',
      jsonb_build_object('booking_id',new.request_id,'kind','completion_summary',
        'message','The completion summary is available in the appointment record.'));
  end if;
  return new;
end $$;

create or replace function booking_engine.finalize_v1_completion(wanted uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare source text;
begin
  source:=case when exists(select from booking_engine.v1_completion where booking_id=wanted
    and customer_confirmed_at is not null) then 'customer' else 'automatic' end;
  update booking_engine.v1_completion set finalized_at=clock_timestamp(),finalized_by=source
    where booking_id=wanted and finalized_at is null and disputed_at is null
      and service_performed_at is not null
      and (customer_confirmed_at is not null or reported_at+interval '48 hours'<=clock_timestamp())
      and booking_engine.v1_paid_state(wanted) in ('cash','external','provider_verified');
  if not found then return false; end if;
  perform platform_ops.refresh_welcome_reward(wanted);
  return true;
end $$;

create or replace function booking_engine.finalize_due_v1_completions() returns integer
language plpgsql security definer set search_path='' as $$
declare wanted uuid; total integer:=0;
begin
  for wanted in select booking_id from booking_engine.v1_completion
    where finalized_at is null and disputed_at is null and service_performed_at is not null
      and reported_at+interval '48 hours'<=clock_timestamp()
      and booking_engine.v1_paid_state(booking_id) in ('cash','external','provider_verified')
    order by reported_at limit 100 for update skip locked
  loop
    if booking_engine.finalize_v1_completion(wanted) then total:=total+1; end if;
  end loop;
  return total;
end $$;

create or replace function platform_ops.refresh_welcome_reward(wanted uuid) returns void
language plpgsql security definer set search_path='' as $$
declare customer uuid; eligible boolean; total integer; deposit_ref text; reason text;
begin
  select customer_id into customer from public.booking_requests where id=wanted;
  if customer is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(customer::text,8274));
  select c.id into deposit_ref
    from stripe_sandbox.charges c
    join stripe_sandbox.checkouts k on k.id=c.checkout_id and k.phase='deposit'
    join stripe_sandbox.snapshots s on s.id=k.snapshot_id
    join stripe_sandbox.payment_routes route on route.booking_id=c.booking_id and route.architecture='direct_v1'
    where c.booking_id=wanted and c.disposition='accepted' and c.external_refunded<c.gross
      and s.protection=299 order by c.recorded_at,c.id limit 1;
  eligible:=false;
  reason:=null;
  if not exists(select from booking_engine.v1_completion where booking_id=wanted) then
    -- Preserve the established qualification path for historical or legacy
    -- appointments that do not have the individual completion record.
    perform platform_ops.refresh_legacy_welcome_reward(wanted);
    return;
  elsif exists(select from public.booking_requests where id=wanted and status in ('cancelled_customer','cancelled_professional','no_show')) then
    reason:='cancelled_or_no_show';
  elsif not exists(select from booking_engine.v1_completion where booking_id=wanted and finalized_at is not null and disputed_at is null) then
    reason:='completion_not_finalized';
  elsif deposit_ref is null then
    reason:='deposit_or_booking_fee_not_settled';
  elsif booking_engine.v1_paid_state(wanted) not in ('provider_verified','cash','external') then
    reason:='financial_balance_not_settled';
  elsif trust_ops.financial_hold(wanted) then
    reason:='financial_hold_or_dispute';
  elsif exists(select from stripe_sandbox.charges x where x.booking_id=wanted and exists(
      select from stripe_sandbox.disputes y where y.charge_id=x.id and y.status not in ('won','warning_closed'))) then
    reason:='payment_dispute';
  elsif exists(select from trust_ops.cases c where c.booking_id=wanted and c.status<>'resolved'
      and c.kind in ('dispute','fraud','refund')) then
    reason:='unresolved_relevant_case';
  else
    eligible:=true;
  end if;
  if not eligible and not exists(select from platform_ops.welcome_reward_progress where booking_id=wanted) then return; end if;
  insert into platform_ops.welcome_reward_progress(
      booking_id,customer_id,qualifies,deposit_charge_id,completion_recorded_at,qualified_at,invalidation_reason)
    values(wanted,customer,eligible,deposit_ref,
      (select service_performed_at from booking_engine.v1_completion where booking_id=wanted),
      case when eligible then clock_timestamp() end,case when eligible then null else reason end)
    on conflict(booking_id) do update set
      customer_id=excluded.customer_id,qualifies=excluded.qualifies,deposit_charge_id=excluded.deposit_charge_id,
      completion_recorded_at=excluded.completion_recorded_at,
      qualified_at=case when excluded.qualifies and not platform_ops.welcome_reward_progress.qualifies
        then coalesce(platform_ops.welcome_reward_progress.qualified_at,clock_timestamp())
        when excluded.qualifies then platform_ops.welcome_reward_progress.qualified_at else null end,
      invalidation_reason=case when excluded.qualifies then null else excluded.invalidation_reason end,
      checked_at=clock_timestamp();
  select count(*) into total from platform_ops.welcome_reward_progress where customer_id=customer and qualifies;
  insert into platform_ops.welcome_rewards(customer_id,state,earned_at)
    values(customer,case when total>=5 then 'earned' else 'pending' end,case when total>=5 then clock_timestamp() end)
  on conflict(customer_id) do update set
    state=case when total>=5 then 'earned' when welcome_rewards.earned_at is not null then 'reversed' else 'pending' end,
    earned_at=coalesce(welcome_rewards.earned_at,excluded.earned_at),updated_at=clock_timestamp()
    where welcome_rewards.state not in ('reserved','redeemed');
end $$;

create or replace function public.favored_v1_completion(wanted uuid, command text, method text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); result jsonb; x booking_engine.v1_completion; invoice jsonb;
begin
  if trust_ops.participant(wanted,actor) is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  if command='external-balance' and booking_engine.individual_invoice(wanted) is not null then
    raise exception 'Record external payments on the appointment invoice.' using errcode='22023';
  end if;
  result:=public.favored_v1_completion_before_invoice(wanted,command,method);
  select * into x from booking_engine.v1_completion where booking_id=wanted;
  if command='read' and x.booking_id is not null then
    invoice:=booking_engine.individual_invoice(wanted);
    return result||jsonb_build_object(
      'service_performed_at',x.service_performed_at,
      'completion_summary_sent_at',x.completion_summary_sent_at,
      'finalized_by',x.finalized_by,
      'state',case when x.disputed_at is not null then 'completion_disputed'
        when x.finalized_at is not null and exists(select from platform_ops.welcome_reward_progress p where p.booking_id=wanted and p.qualifies)
          then 'loyalty_qualified'
        when x.finalized_at is not null then 'completion_finalized'
        when x.service_performed_at is not null and booking_engine.v1_paid_state(wanted)='outstanding' then 'service_performed'
        when x.service_performed_at is not null then 'customer_confirmation_pending'
        else 'appointment_confirmed' end,
      'financially_settled',booking_engine.v1_paid_state(wanted) in ('cash','external','provider_verified'),
      'outstanding',case when invoice is null then null else (invoice->>'outstanding')::integer end);
  end if;
  return result;
end $$;

create or replace function public.welcome_reward_summary() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('count',least((select count(*) from platform_ops.welcome_reward_progress p
    where p.customer_id=booking_engine.actor() and p.qualifies),5),'amount',500,
    'state',coalesce(r.state,'pending'),'eligible',coalesce(r.state in ('earned','reserved','redeemed'),false),
    'redemption_enabled',false,
    'requirements','Complete five eligible individual appointments booked through Favored. Deposits and booking fees must be paid through Favored; cash or supported external balance payments still qualify.')
  from (select 1) root left join platform_ops.welcome_rewards r on r.customer_id=booking_engine.actor();
$$;

revoke all on function public.favored_v1_completion(uuid,text,text),public.welcome_reward_summary() from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_completion(uuid,text,text),public.welcome_reward_summary() to authenticated;
notify pgrst, 'reload schema';
