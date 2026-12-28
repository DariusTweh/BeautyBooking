create table platform_ops.welcome_reward_progress (
  booking_id uuid primary key references public.booking_requests,
  customer_id uuid not null references auth.users,
  qualifies boolean not null,
  checked_at timestamptz not null default clock_timestamp()
);
create index welcome_reward_customer on platform_ops.welcome_reward_progress(customer_id) where qualifies;

create table platform_ops.welcome_rewards (
  customer_id uuid primary key references auth.users,
  cents integer not null default 500 check(cents=500),
  state text not null default 'pending' check(state in ('pending','earned','reserved','redeemed','reversed')),
  earned_at timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);
alter table platform_ops.welcome_reward_progress enable row level security;
alter table platform_ops.welcome_rewards enable row level security;
revoke all on platform_ops.welcome_reward_progress,platform_ops.welcome_rewards from public,anon,authenticated,service_role;

create function platform_ops.refresh_welcome_reward(wanted uuid) returns void
language plpgsql security definer set search_path='' as $$
declare customer uuid; eligible boolean; total integer;
begin
  select customer_id into customer from public.booking_requests where id=wanted;
  if customer is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(customer::text,8274));
  select exists(
    select from public.booking_requests r join stripe_sandbox.payment_routes route on route.booking_id=r.id
      join stripe_sandbox.snapshots s on s.booking_id=r.id
      join stripe_sandbox.checkouts k on k.snapshot_id=s.id and k.phase='deposit'
      join stripe_sandbox.charges c on c.checkout_id=k.id and c.disposition='accepted'
    where r.id=wanted and r.status='completed' and route.architecture='direct_v1' and s.protection=299
      and not trust_ops.financial_hold(r.id)
      and not exists(select from stripe_sandbox.charges x where x.booking_id=r.id and (x.external_refunded>0
        or exists(select from stripe_sandbox.disputes y where y.charge_id=x.id and y.status not in ('won','warning_closed'))
        or exists(select from stripe_sandbox.refunds f where f.charge_id=x.id and f.status not in ('failed','canceled'))))
      and s.labor+s.materials+s.protection<=(
        select coalesce(sum(x.gross),0) from stripe_sandbox.charges x
        where x.booking_id=r.id and x.disposition='accepted')
  ) into eligible;
  if not eligible and not exists(select from platform_ops.welcome_reward_progress where booking_id=wanted) then return; end if;
  insert into platform_ops.welcome_reward_progress(booking_id,customer_id,qualifies)
    values(wanted,customer,eligible) on conflict(booking_id) do update
    set qualifies=excluded.qualifies,checked_at=clock_timestamp()
    where welcome_reward_progress.qualifies is distinct from excluded.qualifies;
  select count(*) into total from platform_ops.welcome_reward_progress where customer_id=customer and qualifies;
  insert into platform_ops.welcome_rewards(customer_id,state,earned_at)
    values(customer,case when total>=5 then 'earned' else 'pending' end,case when total>=5 then clock_timestamp() end)
  on conflict(customer_id) do update set
    state=case when total>=5 then 'earned' when welcome_rewards.earned_at is not null then 'reversed' else 'pending' end,
    earned_at=coalesce(welcome_rewards.earned_at,excluded.earned_at),updated_at=clock_timestamp()
    where welcome_rewards.state not in ('reserved','redeemed');
end $$;

create function platform_ops.welcome_reward_booking_changed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='completed' or old.status='completed' then perform platform_ops.refresh_welcome_reward(new.id); end if;
  return new;
end $$;
create trigger welcome_reward_booking_changed after update of status on public.booking_requests
for each row execute function platform_ops.welcome_reward_booking_changed();

create function platform_ops.welcome_reward_payment_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare booking uuid;
begin
  if tg_table_name='charges' then booking:=new.booking_id;
  else select c.booking_id into booking from stripe_sandbox.charges c where c.id=new.charge_id; end if;
  if exists(select from public.booking_requests where id=booking and status='completed')
    or exists(select from platform_ops.welcome_reward_progress where booking_id=booking) then
    perform platform_ops.refresh_welcome_reward(booking);
  end if;
  return new;
end $$;
create trigger welcome_reward_capture after insert or update of external_refunded,disposition on stripe_sandbox.charges
for each row execute function platform_ops.welcome_reward_payment_changed();
create trigger welcome_reward_refund after insert or update of status on stripe_sandbox.refunds
for each row execute function platform_ops.welcome_reward_payment_changed();
create trigger welcome_reward_dispute after insert or update of status on stripe_sandbox.disputes
for each row execute function platform_ops.welcome_reward_payment_changed();

create function public.welcome_reward_summary() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('count',least((select count(*) from platform_ops.welcome_reward_progress p
    where p.customer_id=booking_engine.actor() and p.qualifies),5),'amount',500,'state',coalesce(r.state,'pending'))
  from (select 1) root left join platform_ops.welcome_rewards r on r.customer_id=booking_engine.actor();
$$;
revoke execute on function platform_ops.refresh_welcome_reward(uuid),platform_ops.welcome_reward_booking_changed(),
  platform_ops.welcome_reward_payment_changed(),public.welcome_reward_summary() from public,anon,authenticated,service_role;
grant execute on function public.welcome_reward_summary() to authenticated;
