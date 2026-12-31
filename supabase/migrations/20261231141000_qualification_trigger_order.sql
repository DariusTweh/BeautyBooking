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
    if exists(select from public.bookings b join booking_engine.v1_terms t on t.quote_id=b.active_quote_id where b.id=wanted) then return; end if;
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
        when excluded.qualifies then coalesce(platform_ops.welcome_reward_progress.qualified_at,clock_timestamp()) else null end,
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
