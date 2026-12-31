alter table platform_ops.reward_settlements
  add column customer_refunded_cents integer not null default 0 check (customer_refunded_cents between 0 and customer_cents),
  add column supplement_reversed_cents integer not null default 0 check (supplement_reversed_cents between 0 and supplement);

update platform_ops.reward_settlements
set customer_refunded_cents=customer_cents,supplement_reversed_cents=supplement
where state='reversed';

create function platform_ops.finish_cumulative_reward_unwind(
  wanted uuid, refunded integer, reversal_transactions text[], platform_account text,
  latest_reversal text, latest_refund text, eligible_full boolean
) returns void language plpgsql security definer set search_path='' as $$
declare
  settlement platform_ops.reward_settlements;
  recovered integer;
  counted integer;
  target integer;
begin
  select * into settlement from platform_ops.reward_settlements where id=wanted for update;
  if settlement.state='reversed' then return; end if;
  if settlement.id is null or settlement.state not in ('settled','review') or settlement.transfer_id is null
    or refunded<settlement.customer_refunded_cents or refunded>settlement.customer_cents
    or refunded<>(select coalesce(sum(amount),0) from stripe_sandbox.refunds
      where charge_id=settlement.charge_id and status='succeeded')
    or not exists(select from stripe_sandbox.charges where id=settlement.charge_id
      and gross=settlement.customer_cents and external_refunded=refunded) then
    raise exception 'Verified reward refund required.';
  end if;
  target:=round(settlement.supplement::numeric*refunded/settlement.customer_cents);
  select coalesce(sum(gross),0),count(*) into recovered,counted from stripe_sandbox.cash
  where account_id=platform_account and transaction_id=any(reversal_transactions)
    and source_id=settlement.transfer_id and currency='usd' and kind='transfer_refund' and gross=net and fee=0;
  if recovered<>target or counted<>cardinality(reversal_transactions) or recovered<settlement.supplement_reversed_cents then
    raise exception 'Verified proportional supplement reversal required.';
  end if;

  update platform_ops.reward_settlements set customer_refunded_cents=refunded,supplement_reversed_cents=recovered,
    refund_id=latest_refund,reversal_id=latest_reversal,reversal_platform_txn=reversal_transactions[1],
    state=case when refunded<customer_cents then 'settled' when eligible_full then 'reversed' else 'review' end,
    last_error=case when refunded=customer_cents and not eligible_full then 'FullRewardRefundEligibilityReview' end,
    updated_at=clock_timestamp() where id=wanted;
  if refunded=settlement.customer_cents and eligible_full then
    update platform_ops.welcome_rewards set state=case when (select count(*) from platform_ops.welcome_reward_progress
      where customer_id=settlement.customer_id and qualifies)>=5 then 'earned' else 'reversed' end,
      updated_at=clock_timestamp() where customer_id=settlement.customer_id and state='redeemed';
  end if;
end $$;
revoke all on function platform_ops.finish_cumulative_reward_unwind(uuid,integer,text[],text,text,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function platform_ops.finish_cumulative_reward_unwind(uuid,integer,text[],text,text,text,boolean)
  to beauty_sandbox_worker;

create or replace function booking_engine.individual_invoice(wanted uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare invoice jsonb; settlement platform_ops.reward_settlements; refunded integer; deposited integer; balance integer;
begin
  invoice:=booking_engine.individual_invoice_before_reward(wanted);
  if invoice is null then return null; end if;
  select s.* into settlement from platform_ops.reward_settlements s
    where booking_id=wanted and state<>'released' order by created_at desc limit 1;
  if settlement.id is null then return invoice; end if;
  select external_refunded into refunded from stripe_sandbox.charges where id=settlement.charge_id;
  invoice:=invoice||jsonb_build_object('booking_fee',0,'normal_booking_fee',299,'reward_settlement',settlement.state,
    'reward_customer_paid',settlement.customer_cents-settlement.customer_refunded_cents,
    'reward_supplement',settlement.supplement-settlement.supplement_reversed_cents,'reward_application_fee',0,
    'reconciliation',(invoice->>'reconciliation')::boolean or settlement.state not in ('settled','reversed')
      or refunded is distinct from settlement.customer_refunded_cents);
  if settlement.state in ('settled','reversed') then
    deposited:=settlement.customer_cents-settlement.customer_refunded_cents+settlement.supplement-settlement.supplement_reversed_cents;
    balance:=(invoice->>'total')::integer-deposited-(invoice->>'electronic_paid')::integer-(invoice->>'external_paid')::integer;
    invoice:=invoice||jsonb_build_object('deposit_paid',deposited,
      'outstanding',case when (invoice->>'active')::boolean then greatest(0,balance) else 0 end,
      'overpayment',case when (invoice->>'active')::boolean then greatest(0,-balance) else 0 end);
  end if;
  return invoice;
end $$;
