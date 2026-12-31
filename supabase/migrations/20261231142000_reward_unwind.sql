alter table platform_ops.reward_settlements add column if not exists refund_id text,add column if not exists reversal_platform_txn text;
create or replace function platform_ops.finish_reward_unwind(wanted uuid,reversal text,reversal_cash text,refund text)
returns void language plpgsql security definer set search_path='' as $$
declare d platform_ops.reward_settlements;
begin
 select * into d from platform_ops.reward_settlements where id=wanted for update;
 if d.state='reversed' then return; end if;
 if d.transfer_id is null or not exists(select from stripe_sandbox.cash where transaction_id=reversal_cash
   and source_id=d.transfer_id and kind='transfer_refund' and gross=201 and net=201 and fee=0) then raise exception 'Verified full supplement reversal required.'; end if;
 update platform_ops.reward_settlements set reversal_id=reversal,reversal_platform_txn=reversal_cash,
   refund_id=refund,state='review',updated_at=clock_timestamp() where id=wanted;
 if not exists(select from stripe_sandbox.refunds f join stripe_sandbox.charges c on c.id=f.charge_id
   where f.id=refund and f.status='succeeded' and f.charge_id=d.charge_id and f.amount=d.customer_cents
   and c.external_refunded=c.gross) then return; end if;
 update platform_ops.reward_settlements set state='reversed',last_error=null where id=wanted;
 update platform_ops.welcome_rewards set state=case when (select count(*) from platform_ops.welcome_reward_progress
  where customer_id=d.customer_id and qualifies)>=5 then 'earned' else 'reversed' end,
  updated_at=clock_timestamp() where customer_id=d.customer_id;
end $$;
revoke all on function platform_ops.finish_reward_unwind(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function platform_ops.finish_reward_unwind(uuid,text,text,text) to beauty_sandbox_worker;
