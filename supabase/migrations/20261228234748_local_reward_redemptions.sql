-- This isolated ledger is only writable by the migration owner/local fixture runner.
-- Stripe workers and customer APIs cannot fund or settle these records.
create table platform_ops.reward_fixture_funding (
  reference uuid primary key,
  settled_cents integer not null check (settled_cents>0),
  recorded_at timestamptz not null default clock_timestamp()
);

create table platform_ops.reward_redemptions (
  id uuid primary key,
  customer_id uuid not null references platform_ops.welcome_rewards,
  booking_id uuid not null references public.booking_requests,
  quote_id uuid not null references public.booking_quotes,
  merchant text not null references stripe_sandbox.merchant_accounts,
  method text not null check (method in ('full_supplement','fee_waiver')),
  service_cents integer not null,
  deposit_cents integer not null check (deposit_cents between 251 and service_cents),
  fee_cents integer generated always as (case when method='fee_waiver' then 0 else 299 end) stored,
  supplement_cents integer generated always as (case when method='fee_waiver' then 201 else 500 end) stored,
  customer_cents integer generated always as (deposit_cents-201) stored,
  state text not null default 'reserved' check (state in ('reserved','captured','settled','released','expired','review','reversed')),
  expires_at timestamptz not null,
  capture_reference text unique,
  settlement_reference text unique,
  created_at timestamptz not null default clock_timestamp()
);
create unique index reward_one_active_redemption on platform_ops.reward_redemptions(customer_id)
  where state in ('reserved','captured','settled','review');
create unique index reward_one_active_appointment on platform_ops.reward_redemptions(booking_id)
  where state in ('reserved','captured','settled','review');
create index reward_reservations_by_deadline on platform_ops.reward_redemptions(expires_at) where state='reserved';

create table platform_ops.reward_redemption_events (
  id uuid primary key,
  redemption_id uuid not null references platform_ops.reward_redemptions,
  kind text not null,
  reference text,
  cents integer,
  resulting_state text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index reward_redemption_event_history on platform_ops.reward_redemption_events(redemption_id,created_at);
alter table platform_ops.reward_fixture_funding enable row level security;
alter table platform_ops.reward_redemptions enable row level security;
alter table platform_ops.reward_redemption_events enable row level security;
revoke all on platform_ops.reward_fixture_funding,platform_ops.reward_redemptions,platform_ops.reward_redemption_events
  from public,anon,authenticated,service_role,beauty_sandbox_worker,beauty_notification_worker;

create function platform_ops.reward_fixture_balance() returns bigint
language sql stable set search_path='' as $$
  select coalesce((select sum(settled_cents) from platform_ops.reward_fixture_funding),0)-
    coalesce((select sum(supplement_cents) from platform_ops.reward_redemptions
      where state in ('reserved','captured','settled','review')),0);
$$;

create function platform_ops.sync_fixture_reward_state(who uuid) returns void
language sql set search_path='' as $$
  update platform_ops.welcome_rewards w set
    state=case when exists(select from platform_ops.reward_redemptions d where d.customer_id=who and d.state='settled')
      then 'redeemed' when exists(select from platform_ops.reward_redemptions d where d.customer_id=who and d.state in ('reserved','captured','review'))
      then 'reserved' when (select count(*) from platform_ops.welcome_reward_progress p where p.customer_id=who and p.qualifies)>=5
      then 'earned' else 'reversed' end, updated_at=clock_timestamp()
  where w.customer_id=who;
$$;

create function platform_ops.reserve_fixture_reward(operation uuid, who uuid, appointment uuid, quote uuid, owner_account text, selected text)
returns uuid language plpgsql set search_path='' as $$
declare request public.booking_requests; existing platform_ops.reward_redemptions; terms record;
  cost integer; expiry timestamptz;
begin
  if selected is null or selected not in ('full_supplement','fee_waiver') then raise exception 'Unknown reward method.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(who::text,8274));
  perform pg_advisory_xact_lock(837401);
  select * into existing from platform_ops.reward_redemptions where id=operation;
  if found then
    if (existing.customer_id,existing.booking_id,existing.quote_id,existing.merchant,existing.method)
      is distinct from (who,appointment,quote,owner_account,selected)
    then raise exception 'Conflicting reward operation.' using errcode='22023'; end if;
    return existing.id;
  end if;
  if not exists(select from platform_ops.welcome_rewards where customer_id=who and state='earned')
    or (select count(*) from platform_ops.welcome_reward_progress where customer_id=who and qualifies)<5
  then raise exception 'This reward is unavailable.' using errcode='22023'; end if;

  select * into request from public.booking_requests where id=appointment;
  if request.customer_id is distinct from who or request.pending_quote_id is distinct from quote
    or request.status<>'awaiting_confirmation' or trust_ops.financial_hold(appointment)
    or not exists(select from stripe_sandbox.merchant_accounts where account_id=owner_account and business_id=request.business_id)
    or exists(select from stripe_sandbox.payment_routes r where r.booking_id=appointment
      and (r.architecture<>'direct_v1' or r.merchant_account_id is distinct from owner_account))
  then raise exception 'Invalid reward appointment and merchant.' using errcode='42501'; end if;
  select q.total_cents as service,booking_engine.policy_deposit(q.total_cents,coalesce(g.policy,'{}')) as deposit,q.expires_at
    into terms from public.booking_quotes q left join booking_engine.quote_guidance g on g.quote_id=q.id
    where q.id=quote and q.request_id=appointment;
  expiry:=least(terms.expires_at,clock_timestamp()+interval '15 minutes');
  if terms.deposit<251 or expiry<=clock_timestamp() then raise exception 'The deposit or hold cannot support a reward.' using errcode='22023'; end if;
  cost:=case when selected='full_supplement' then 500 else 201 end;
  if platform_ops.reward_fixture_balance()<cost then raise exception 'Insufficient settled reward funds.' using errcode='22023'; end if;
  insert into platform_ops.reward_redemptions(id,customer_id,booking_id,quote_id,merchant,method,service_cents,deposit_cents,expires_at)
    values(operation,who,appointment,quote,owner_account,selected,terms.service,terms.deposit,expiry);
  insert into platform_ops.reward_redemption_events(id,redemption_id,kind,resulting_state)
    values(gen_random_uuid(),operation,'reserved','reserved');
  perform platform_ops.sync_fixture_reward_state(who);
  return operation;
end $$;

create function platform_ops.apply_fixture_reward_event(event_id uuid, wanted uuid, event_kind text, provider_ref text default null, amount integer default null)
returns text language plpgsql set search_path='' as $$
declare item platform_ops.reward_redemptions; prior platform_ops.reward_redemption_events; next_state text;
begin
  select * into strict item from platform_ops.reward_redemptions where id=wanted;
  perform pg_advisory_xact_lock(hashtextextended(item.customer_id::text,8274));
  perform pg_advisory_xact_lock(837401);
  select * into strict item from platform_ops.reward_redemptions where id=wanted;
  select * into prior from platform_ops.reward_redemption_events where id=event_id;
  if found then
    if (prior.redemption_id,prior.kind,prior.reference,prior.cents) is distinct from (wanted,event_kind,provider_ref,amount)
    then raise exception 'Conflicting reward event.' using errcode='22023'; end if;
    return prior.resulting_state;
  end if;
  next_state:=item.state;
  case event_kind
  when 'capture' then
    if amount is distinct from item.customer_cents or nullif(provider_ref,'') is null
      then raise exception 'Invalid reward capture.' using errcode='22023'; end if;
    if item.state='reserved' and item.expires_at>clock_timestamp() then
      next_state:='captured';
      update platform_ops.reward_redemptions set capture_reference=provider_ref where id=wanted;
    elsif item.state='reserved' then next_state:='expired';
    elsif item.state in ('released','expired') then null;
    elsif item.capture_reference is distinct from provider_ref then raise exception 'Unexpected capture reference.' using errcode='22023';
    end if;
  when 'settlement' then
    if amount is distinct from item.supplement_cents or nullif(provider_ref,'') is null
      then raise exception 'Invalid reward settlement.' using errcode='22023'; end if;
    if item.state='captured' then
      next_state:='settled';
      update platform_ops.reward_redemptions set settlement_reference=provider_ref where id=wanted;
    elsif item.settlement_reference is distinct from provider_ref then raise exception 'Unavailable reward settlement.' using errcode='22023';
    end if;
  when 'cancel','payment_failed' then
    if item.state='reserved' then next_state:='released'; end if;
  when 'expire' then
    if item.state='reserved' and item.expires_at<=clock_timestamp() then next_state:='expired'; end if;
  when 'partial_refund','dispute','settlement_failed','eligibility_lost' then
    if item.state in ('captured','settled') then next_state:='review';
    elsif item.state='reserved' and event_kind='eligibility_lost' then next_state:='released'; end if;
  when 'full_unwind' then
    -- This is a fixture confirmation of BOTH the full customer refund and
    -- the supplement reversal, or a confirmation that no supplement settled.
    if item.state in ('captured','settled','review') and amount=item.customer_cents and nullif(provider_ref,'') is not null
      then next_state:='reversed';
    elsif item.state<>'reversed' then raise exception 'Unverified reward unwind.' using errcode='22023';
    end if;
  else raise exception 'Unknown reward event.' using errcode='22023';
  end case;
  update platform_ops.reward_redemptions set state=next_state where id=wanted and state is distinct from next_state;
  insert into platform_ops.reward_redemption_events(id,redemption_id,kind,reference,cents,resulting_state)
    values(event_id,wanted,event_kind,provider_ref,amount,next_state);
  perform platform_ops.sync_fixture_reward_state(item.customer_id);
  return next_state;
end $$;

create function platform_ops.expire_fixture_rewards(batch integer default 100) returns integer
language plpgsql set search_path='' as $$
declare item record; expired integer:=0;
begin
  for item in select id,customer_id from platform_ops.reward_redemptions where state='reserved' and expires_at<=clock_timestamp()
    order by expires_at limit greatest(1,least(coalesce(batch,100),100))
  loop
    if pg_try_advisory_xact_lock(hashtextextended(item.customer_id::text,8274)) and
      platform_ops.apply_fixture_reward_event(gen_random_uuid(),item.id,'expire')='expired'
      then expired:=expired+1; end if;
  end loop;
  return expired;
end $$;

create function platform_ops.recheck_fixture_reward_qualification() returns trigger
language plpgsql security definer set search_path='' as $$
declare item uuid;
begin
  if new.qualifies or not old.qualifies then return new; end if;
  if (select count(*) from platform_ops.welcome_reward_progress p where p.customer_id=new.customer_id and p.qualifies)>=5 then
    return new;
  end if;
  select id into item from platform_ops.reward_redemptions where customer_id=new.customer_id and state in ('reserved','captured','settled');
  if item is not null then
    perform platform_ops.apply_fixture_reward_event(gen_random_uuid(),item,'eligibility_lost');
  end if;
  return new;
end $$;
create trigger recheck_fixture_reward_qualification after update of qualifies on platform_ops.welcome_reward_progress
for each row execute function platform_ops.recheck_fixture_reward_qualification();

create function public.customer_reward_history() returns table(id uuid,booking uuid,status text,activity_at timestamptz)
language sql stable security definer set search_path='' as $$
  select e.id,d.booking_id,e.resulting_state,e.created_at from platform_ops.reward_redemption_events e
  join platform_ops.reward_redemptions d on d.id=e.redemption_id
  where d.customer_id=booking_engine.actor()
  order by e.created_at desc,e.id desc limit 30;
$$;
revoke execute on function platform_ops.reward_fixture_balance(),platform_ops.sync_fixture_reward_state(uuid),
  platform_ops.reserve_fixture_reward(uuid,uuid,uuid,uuid,text,text),
  platform_ops.apply_fixture_reward_event(uuid,uuid,text,text,integer),platform_ops.expire_fixture_rewards(integer),
  platform_ops.recheck_fixture_reward_qualification(),public.customer_reward_history()
  from public,anon,authenticated,service_role,beauty_sandbox_worker,beauty_notification_worker;
grant execute on function public.customer_reward_history() to authenticated;
