-- Internal sandbox accounting only. None of these records authorize spending.
create table platform_ops.reward_reserve_policies (
  version integer primary key check (version>0),
  cents_per_qualifying_booking integer not null check (cents_per_qualifying_booking between 0 and 500),
  cap_cents integer not null check (cap_cents between 0 and 500)
);
insert into platform_ops.reward_reserve_policies(version,cents_per_qualifying_booking,cap_cents) values(1,100,500);

create table platform_ops.reward_earmark_entries (
  id bigint generated always as identity primary key,
  customer_id uuid not null references auth.users,
  booking_id uuid references public.booking_requests,
  policy_version integer not null references platform_ops.reward_reserve_policies,
  qualifying_bookings integer not null check (qualifying_bookings>=0),
  delta_cents integer not null check (delta_cents between -500 and 500 and delta_cents<>0),
  target_cents integer not null check (target_cents between 0 and 500),
  recorded_at timestamptz not null default clock_timestamp()
);
create index reward_earmark_customer_idx on platform_ops.reward_earmark_entries(customer_id,id desc);
alter table platform_ops.reward_reserve_policies enable row level security;
alter table platform_ops.reward_earmark_entries enable row level security;
revoke all on platform_ops.reward_reserve_policies,platform_ops.reward_earmark_entries
  from public,anon,authenticated,service_role,beauty_sandbox_worker,beauty_notification_worker;

create function platform_ops.refresh_reward_earmark(customer uuid, source_booking uuid) returns void
language plpgsql security definer set search_path='' as $$
declare rule platform_ops.reward_reserve_policies; qualifying integer; current_cents integer; target integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(customer::text,8274));
  select * into strict rule from platform_ops.reward_reserve_policies order by version desc limit 1;
  select count(*)::int into qualifying from platform_ops.welcome_reward_progress where customer_id=customer and qualifies;
  select target_cents into current_cents from platform_ops.reward_earmark_entries
    where customer_id=customer order by id desc limit 1;
  current_cents:=coalesce(current_cents,0);
  target:=least(rule.cap_cents,qualifying::bigint*rule.cents_per_qualifying_booking)::int;
  if target=current_cents then return; end if;
  insert into platform_ops.reward_earmark_entries(customer_id,booking_id,policy_version,qualifying_bookings,delta_cents,target_cents)
    values(customer,source_booking,rule.version,qualifying,target-current_cents,target);
end $$;

create function platform_ops.reward_earmark_progress_changed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform platform_ops.refresh_reward_earmark(new.customer_id,new.booking_id);
  return new;
end $$;
create trigger update_reward_earmark after insert or update of qualifies on platform_ops.welcome_reward_progress
for each row execute function platform_ops.reward_earmark_progress_changed();

-- Backfill the current target once for existing progress. A later policy
-- revision may call the same refresh for affected customers.
select platform_ops.refresh_reward_earmark(customer_id,null) from (
  select distinct customer_id from platform_ops.welcome_reward_progress where qualifies
) customers;

create function platform_ops.sandbox_treasury_summary(platform_account text) returns jsonb
language sql stable set search_path='' as $$
  with fees as (
    select id,cents,refunded_cents,balance_txn from stripe_sandbox.application_fees
    union all
    select id,cents,refunded_cents,null from group_pay.application_fees
  ), revenue as (
    select coalesce(sum(f.cents),0) as gross,
      coalesce(sum(f.refunded_cents),0) as reversals,
      coalesce(sum(f.cents) filter(where c.availability='pending'),0) as pending_gross,
      coalesce(sum(c.net-f.refunded_cents) filter(where c.availability='available'),0) as settled_net,
      coalesce(sum(f.cents) filter(where c.transaction_id is null),0) as unmatched_gross
    from fees f
    left join lateral (
      select x.transaction_id,x.net,x.availability from stripe_sandbox.cash x
      where x.account_id=platform_account and x.kind='application_fee' and x.currency='usd'
        and x.source_id=f.id and x.gross=f.cents and (f.balance_txn is null or f.balance_txn=x.transaction_id)
      order by x.transaction_id limit 1
    ) c on true
  ), earmarks as (
    select coalesce(sum(delta_cents),0) as cents from platform_ops.reward_earmark_entries
  ), rewards as (
    select coalesce(sum(cents) filter(where state='earned'),0) as earned,
      coalesce(sum(cents) filter(where state='reserved'),0) as reserved,
      coalesce(sum(cents) filter(where state='redeemed'),0) as redeemed
    from platform_ops.welcome_rewards
  )
  select jsonb_build_object('scope','sandbox','gross_platform_fees',revenue.gross,
    'platform_fee_reversals',revenue.reversals,'pending_platform_fee_gross',revenue.pending_gross,
    'settled_platform_fee_net',revenue.settled_net,'unmatched_platform_fee_gross',revenue.unmatched_gross,
    'internal_earmark_target',earmarks.cents,'earned_reward_obligations',rewards.earned,
    'reserved_reward_obligations',rewards.reserved,'redeemed_rewards',rewards.redeemed)
  from revenue,earmarks,rewards;
$$;
revoke execute on function platform_ops.refresh_reward_earmark(uuid,uuid),platform_ops.reward_earmark_progress_changed(),
  platform_ops.sandbox_treasury_summary(text)
  from public,anon,authenticated,service_role,beauty_sandbox_worker,beauty_notification_worker;
