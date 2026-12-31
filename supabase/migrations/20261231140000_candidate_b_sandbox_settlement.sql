-- Provider-backed settlements, independent of the local reward fixture ledger.
create table platform_ops.reward_settlements (
 id uuid primary key default gen_random_uuid(),
 customer_id uuid not null references platform_ops.welcome_rewards,
 booking_id uuid not null references public.booking_requests,
 checkout_id uuid not null unique references stripe_sandbox.checkouts,
 merchant text not null references stripe_sandbox.merchant_accounts,
 supplement integer not null default 201 check(supplement=201),
 customer_cents integer not null check(customer_cents>=50),
 principal integer not null check(principal=customer_cents+201),
 state text not null default 'reserved' check(state in ('reserved','captured','settled','review','released','reversed')),
 charge_id text unique references stripe_sandbox.charges,
 transfer_id text unique,
 platform_txn text unique,
 merchant_txn text unique,
 reversal_id text unique,
 started_at timestamptz,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 last_error text
);
create unique index reward_settlement_one_customer on platform_ops.reward_settlements(customer_id)
 where state not in ('released','reversed');
create unique index reward_settlement_one_booking on platform_ops.reward_settlements(booking_id)
 where state not in ('released','reversed');
alter table platform_ops.reward_settlements enable row level security;
revoke all on platform_ops.reward_settlements from public,anon,authenticated,service_role;
grant usage on schema platform_ops to beauty_sandbox_worker;
grant select,update on platform_ops.reward_settlements to beauty_sandbox_worker;
create policy worker on platform_ops.reward_settlements to beauty_sandbox_worker using(true) with check(true);

create function platform_ops.reserve_reward_settlement(actor uuid,wanted uuid,quote uuid,merchant text,available integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare attempt uuid; s stripe_sandbox.snapshots; k stripe_sandbox.checkouts; result uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('reward-platform-usd',0));
 perform pg_advisory_xact_lock(hashtextextended(actor::text,8274));
 select id into result from platform_ops.reward_settlements where booking_id=wanted and customer_id=actor
   and state not in ('released','reversed');
 if result is not null then return result; end if;
 perform 1 from platform_ops.welcome_rewards where customer_id=actor and state='earned' for update;
 if not found or (select count(*) from platform_ops.welcome_reward_progress where customer_id=actor and qualifies)<5 then
   raise exception 'Earned reward required.' using errcode='22023'; end if;
 if available-coalesce((select sum(supplement) from platform_ops.reward_settlements
   where state in ('reserved','captured','review') and transfer_id is null),0)<201 then
   raise exception 'Insufficient available platform reward funding.' using errcode='22023'; end if;
 attempt:=stripe_sandbox.prepare_checkout(actor,wanted,quote,'deposit',merchant);
 select * into k from stripe_sandbox.checkouts where id=attempt for update;
 select * into s from stripe_sandbox.snapshots where id=k.snapshot_id;
 if k.session_id is not null or k.status<>'creating' or s.protection<>299 or s.deposit<>5000 or s.labor+s.materials<>15000 then
   raise exception 'An unopened eligible deposit is required.' using errcode='22023'; end if;
 insert into platform_ops.reward_settlements(customer_id,booking_id,checkout_id,merchant,customer_cents,principal)
 values(actor,wanted,attempt,merchant,s.deposit-201,s.deposit) returning id into result;
 update stripe_sandbox.checkouts set amount=s.deposit-201 where id=attempt;
 update platform_ops.welcome_rewards set state='reserved',updated_at=clock_timestamp() where customer_id=actor;
 return result;
end $$;
revoke all on function platform_ops.reserve_reward_settlement(uuid,uuid,uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function platform_ops.reserve_reward_settlement(uuid,uuid,uuid,text,integer) to beauty_sandbox_worker;

create function platform_ops.reward_settlement_capture() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update platform_ops.reward_settlements set charge_id=new.id,
 state=case when new.disposition='accepted' and new.gross=customer_cents then 'captured' else 'review' end,
 updated_at=clock_timestamp() where checkout_id=new.checkout_id and state='reserved';
 return new;
end $$;
revoke all on function platform_ops.reward_settlement_capture() from public,anon,authenticated,service_role;
create trigger reward_settlement_capture after insert on stripe_sandbox.charges for each row
 execute function platform_ops.reward_settlement_capture();

create function platform_ops.finish_reward_settlement(wanted uuid,transfer text,platform_cash text,merchant_cash text)
returns void language plpgsql security definer set search_path='' as $$
declare d platform_ops.reward_settlements;
begin
 select * into d from platform_ops.reward_settlements where id=wanted for update;
 if d.state='settled' and d.transfer_id=transfer then return; end if;
 if d.state<>'captured' or not exists(select from stripe_sandbox.cash where transaction_id=platform_cash
   and source_id=transfer and gross=-201 and net=-201 and fee=0)
   or not exists(select from stripe_sandbox.cash where transaction_id=merchant_cash and account_id=d.merchant
    and gross=201 and net=201 and fee=0) then raise exception 'Supplement cash must reconcile first.'; end if;
 update platform_ops.reward_settlements set state='settled',transfer_id=transfer,platform_txn=platform_cash,
 merchant_txn=merchant_cash,updated_at=clock_timestamp(),last_error=null where id=wanted;
 update platform_ops.welcome_rewards set state='redeemed',updated_at=clock_timestamp() where customer_id=d.customer_id;
end $$;
revoke all on function platform_ops.finish_reward_settlement(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function platform_ops.finish_reward_settlement(uuid,text,text,text) to beauty_sandbox_worker;

create function platform_ops.release_abandoned_reward(wanted uuid) returns void
language plpgsql security definer set search_path='' as $$
declare d platform_ops.reward_settlements;
begin
 select * into d from platform_ops.reward_settlements where id=wanted for update;
 if d.state='released' then return; end if;
 if d.state<>'reserved' or d.charge_id is not null or not exists(select from stripe_sandbox.checkouts
   where id=d.checkout_id and status='expired') then raise exception 'Verified Checkout expiration required.'; end if;
 update platform_ops.reward_settlements set state='released',updated_at=clock_timestamp() where id=wanted;
 update platform_ops.welcome_rewards set state=case when (select count(*) from platform_ops.welcome_reward_progress
   where customer_id=d.customer_id and qualifies)>=5 then 'earned' else 'reversed' end,
   updated_at=clock_timestamp() where customer_id=d.customer_id and state='reserved';
end $$;
revoke all on function platform_ops.release_abandoned_reward(uuid) from public,anon,authenticated,service_role;
grant execute on function platform_ops.release_abandoned_reward(uuid) to beauty_sandbox_worker;
