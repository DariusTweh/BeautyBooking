-- Sandbox-only routing. Legacy platform charge ownership is represented by legacy_v1.
-- A legacy recipient is a different field from the owner of a direct charge.
create table stripe_sandbox.merchant_accounts (
  account_id text primary key check (account_id ~ '^acct_[A-Za-z0-9]+$'),
  business_id uuid not null references public.businesses(id),
  unique (business_id,account_id)
);

create table stripe_sandbox.payment_routes (
  booking_id uuid primary key references public.booking_requests(id),
  business_id uuid not null references public.businesses(id),
  architecture text not null check (architecture in ('legacy_v1','direct_v1','review')),
  legacy_recipient_id text check (legacy_recipient_id ~ '^acct_[A-Za-z0-9]+$'),
  merchant_account_id text,
  foreign key (business_id,merchant_account_id) references stripe_sandbox.merchant_accounts(business_id,account_id),
  check (
    (architecture='legacy_v1' and legacy_recipient_id is not null and merchant_account_id is null)
    or (architecture='direct_v1' and merchant_account_id is not null and legacy_recipient_id is null)
    or (architecture='review' and merchant_account_id is null and legacy_recipient_id is null)
  )
);

-- Flag historical inconsistencies for reconciliation. A newly enrolled merchant
-- must never be substituted for a legacy transfer destination.
insert into stripe_sandbox.payment_routes(booking_id,business_id,architecture,legacy_recipient_id)
select distinct s.booking_id,s.business_id,case when evidence.conflict then 'review' else 'legacy_v1' end,
  case when not evidence.conflict then seller.account_id end
from stripe_sandbox.snapshots s join stripe_sandbox.sellers seller on seller.business_id=s.business_id
cross join lateral (select exists (
  select 1 from stripe_sandbox.charges c join stripe_sandbox.transfers t on t.charge_id=c.id
  join stripe_sandbox.jobs j on j.id=t.job_id
  where c.booking_id=s.booking_id and j.input->>'account' is distinct from seller.account_id
) as conflict) evidence;

create function stripe_sandbox.reject_route_change()
returns trigger language plpgsql set search_path='' as $$
begin
  raise exception 'The original payment ownership is immutable.' using errcode='23514';
end;
$$;
create trigger immutable_payment_route before update or delete on stripe_sandbox.payment_routes
for each row execute function stripe_sandbox.reject_route_change();
create trigger immutable_merchant_link before update or delete on stripe_sandbox.merchant_accounts
for each row execute function stripe_sandbox.reject_route_change();

alter table stripe_sandbox.snapshots drop constraint snapshots_business_id_fkey;
alter table stripe_sandbox.snapshots add foreign key (business_id) references public.businesses(id);

create function stripe_sandbox.preserve_legacy_seller()
returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' or new.account_id is distinct from old.account_id or new.business_id is distinct from old.business_id then
    raise exception 'Legacy seller ownership is immutable.' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger preserve_legacy_seller before update of account_id,business_id or delete on stripe_sandbox.sellers
for each row execute function stripe_sandbox.preserve_legacy_seller();

-- Existing recovery, fixture and import paths insert a snapshot without routing.
-- They remain platform-charge lanes and cannot overwrite a pinned route.
create function stripe_sandbox.pin_legacy_snapshot()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from stripe_sandbox.payment_routes where booking_id=new.booking_id) then
    insert into stripe_sandbox.payment_routes(booking_id,business_id,architecture,legacy_recipient_id)
      select new.booking_id,new.business_id,'legacy_v1',account_id from stripe_sandbox.sellers where business_id=new.business_id
      on conflict (booking_id) do nothing;
    if not found and not exists(select 1 from stripe_sandbox.payment_routes where booking_id=new.booking_id) then
      raise exception 'The snapshot has no sandbox payment route.' using errcode='23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger pin_legacy_snapshot before insert on stripe_sandbox.snapshots
for each row execute function stripe_sandbox.pin_legacy_snapshot();

create table stripe_sandbox.launch_policy (
  singleton boolean primary key default true check (singleton),
  commission_cutoff timestamptz not null
);
insert into stripe_sandbox.launch_policy(commission_cutoff) values(clock_timestamp());

alter function stripe_sandbox.first_acquisition(uuid) rename to historical_first_acquisition;
create function stripe_sandbox.first_acquisition(wanted uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.booking_requests r cross join stripe_sandbox.launch_policy policy
    where r.id=wanted and r.created_at<policy.commission_cutoff
  ) and stripe_sandbox.historical_first_acquisition(wanted);
$$;
revoke all on function stripe_sandbox.historical_first_acquisition(uuid) from public,anon,authenticated,service_role,beauty_sandbox_worker;

create table stripe_sandbox.application_fees (
  id text primary key,
  charge_id text not null unique references stripe_sandbox.charges(id),
  merchant_account_id text not null references stripe_sandbox.merchant_accounts(account_id),
  cents integer not null check (cents=299),
  balance_txn text,
  refunded_cents integer not null default 0 check (refunded_cents between 0 and cents)
);

do $$
declare name text;
begin
  foreach name in array array['merchant_accounts','payment_routes','launch_policy','application_fees'] loop
    execute format('alter table stripe_sandbox.%I enable row level security',name);
    execute format('revoke all on stripe_sandbox.%I from public,anon,authenticated,service_role',name);
    execute format('create policy worker on stripe_sandbox.%I to beauty_sandbox_worker using (true) with check (true)',name);
    execute format('grant select on stripe_sandbox.%I to beauty_sandbox_worker',name);
  end loop;
end;
$$;
grant insert on stripe_sandbox.application_fees to beauty_sandbox_worker;
grant update (balance_txn,refunded_cents) on stripe_sandbox.application_fees to beauty_sandbox_worker;

-- Enrolling a dedicated sandbox business also closes the manual quote-accept
-- bypass for its new appointments. Historical and reschedule paths stay scoped
-- to their original booking state.
create or replace function booking_engine.quote_accept(wanted uuid, version_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare item public.booking_requests;
begin
  item := booking_engine.lock_request(wanted, booking_engine.actor());
  if item.status='awaiting_confirmation' and (
    exists (select from stripe_sandbox.snapshots where booking_id=item.id and quote_id=version_id)
    or exists (select 1 from stripe_sandbox.merchant_accounts m cross join stripe_sandbox.launch_policy p
      where m.business_id=item.business_id and item.created_at>=p.commission_cutoff)
  ) then
    raise exception 'This quote requires sandbox checkout.' using errcode='42501';
  end if;
  return booking_engine.quote_accept_without_payment_gate(wanted,version_id);
end;
$$;

create function stripe_sandbox.prepare_checkout(actor uuid, wanted uuid, wanted_quote uuid, installment text, merchant text)
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.booking_requests; q public.booking_quotes; s stripe_sandbox.snapshots;
  route stripe_sandbox.payment_routes; existing stripe_sandbox.checkouts; hold_time timestamptz; total integer; created uuid;
begin
  r := booking_engine.lock_request(wanted, actor);
  if r.customer_id<>actor or not exists (select from auth.users where id=actor and email_confirmed_at is not null and not is_anonymous)
     or exists (select from public.businesses where id=r.business_id and status='suspended') then
    raise exception 'Sandbox checkout is unavailable.' using errcode='42501';
  end if;
  if merchant is not null and trust_ops.financial_hold(wanted) then
    raise exception 'Sandbox payments require review.' using errcode='42501';
  end if;
  select * into route from stripe_sandbox.payment_routes where booking_id=wanted;
  if route.booking_id is null then
    if installment<>'deposit' then raise exception 'A deposit route is required.' using errcode='22023'; end if;
    if merchant is not null then
      if not exists (select 1 from stripe_sandbox.merchant_accounts where business_id=r.business_id and account_id=merchant) then
        raise exception 'Sandbox merchant ownership does not match.' using errcode='42501';
      end if;
      insert into stripe_sandbox.payment_routes(booking_id,business_id,architecture,merchant_account_id)
        values(wanted,r.business_id,'direct_v1',merchant);
    else
      insert into stripe_sandbox.payment_routes(booking_id,business_id,architecture,legacy_recipient_id)
        select wanted,r.business_id,'legacy_v1',account_id from stripe_sandbox.sellers
        where business_id=r.business_id and active and paused_reason is null;
    end if;
    select * into route from stripe_sandbox.payment_routes where booking_id=wanted;
  end if;
  if route.booking_id is null or route.architecture='review' or route.merchant_account_id is distinct from merchant or
     (route.architecture='legacy_v1' and not exists (
       select 1 from stripe_sandbox.sellers where business_id=r.business_id and account_id=route.legacy_recipient_id
         and active and paused_reason is null
     )) then
    raise exception 'The original sandbox payment route is unavailable.' using errcode='42501';
  end if;
  if merchant is not null and exists (
    select 1 from stripe_sandbox.charges c
    where c.booking_id=wanted and c.disposition in ('review','refund_due')
  ) then
    raise exception 'The earlier merchant payment requires reconciliation.' using errcode='22023';
  end if;
  if installment='deposit' then
    if merchant is not null and exists (
      select 1 from stripe_sandbox.snapshots prior join stripe_sandbox.checkouts a on a.snapshot_id=prior.id
      where prior.booking_id=wanted and prior.quote_id<>wanted_quote and a.phase='deposit' and a.status in ('open','creating','review')
    ) then
      raise exception 'The previous Stripe session must close before a revised quote can be paid.' using errcode='22023';
    end if;
    if r.status<>'awaiting_confirmation' or r.pending_quote_id is distinct from wanted_quote then
      raise exception 'This quote is no longer current.' using errcode='22023';
    end if;
    select * into q from public.booking_quotes where id=wanted_quote and request_id=wanted;
    select expires_at into hold_time from public.booking_reservations
      where quote_id=q.id and status='held' and expires_at>clock_timestamp();
    if hold_time is null then raise exception 'The booking hold has expired.' using errcode='22023'; end if;
    insert into stripe_sandbox.snapshots (booking_id,quote_id,business_id,customer_id,hold_expires_at,labor,materials,deposit,protection,cancellation_terms)
    values (wanted,q.id,r.business_id,actor,hold_time,q.labor_cents,q.materials_cents,
      case when q.total_cents between 5001 and 5049 then q.total_cents-50 else least(5000,q.total_cents) end,299,
      case when merchant is null then 'Sandbox only. Cancellation, no-show or an expired booking hold routes captured test funds for a full test refund.'
      else 'Sandbox direct payment. Cancellation or a late capture requires review in this test pass.' end)
    on conflict (booking_id,quote_id) do nothing;
    select * into s from stripe_sandbox.snapshots where booking_id=wanted and quote_id=wanted_quote;
    total:=s.deposit+s.protection;
  elsif installment='balance' then
    select s1.* into s from stripe_sandbox.snapshots s1
    join stripe_sandbox.checkouts c on c.snapshot_id=s1.id
    join stripe_sandbox.charges captured on captured.checkout_id=c.id and captured.disposition='accepted' and captured.phase='deposit'
    where s1.booking_id=wanted;
    if r.status<>'completed' or s.id is null then
      raise exception 'The balance is due after completion.' using errcode='22023';
    end if;
    if merchant is not null and s.quote_id is distinct from wanted_quote then
      raise exception 'This direct balance belongs to the original payment agreement.' using errcode='22023';
    end if;
    total:=s.labor+s.materials-s.deposit;
    hold_time:=clock_timestamp()+interval '24 hours';
  else
    raise exception 'Unknown installment.' using errcode='22023';
  end if;
  if total<50 then raise exception 'This installment is below the sandbox card minimum.' using errcode='22023'; end if;
  select * into existing from stripe_sandbox.checkouts where snapshot_id=s.id and phase=installment and status<>'expired';
  if existing.id is not null then
    if existing.status not in ('open','creating') or existing.expires_at<=clock_timestamp() then
      raise exception 'This installment is already closed or awaiting review.' using errcode='22023';
    end if;
    return existing.id;
  end if;
  insert into stripe_sandbox.checkouts (snapshot_id,phase,amount,expires_at)
    values (s.id,installment,total,hold_time) returning id into created;
  return created;
end;
$$;

create function stripe_sandbox.apply_owned_capture(attempt uuid, payment_intent text, charge text, cents integer, captured_currency text, merchant text)
returns text language plpgsql security definer set search_path='' as $$
declare c stripe_sandbox.checkouts; s stripe_sandbox.snapshots; r public.booking_requests;
  disposition text; confirmed uuid; route stripe_sandbox.payment_routes;
begin
  select * into c from stripe_sandbox.checkouts where id=attempt;
  select * into s from stripe_sandbox.snapshots where id=c.snapshot_id;
  if s.id is null then return 'unmatched'; end if;
  select * into route from stripe_sandbox.payment_routes where booking_id=s.booking_id;
  if route.booking_id is null or route.merchant_account_id is distinct from merchant then return 'conflict'; end if;
  r := booking_engine.lock_request(s.booking_id,s.customer_id);
  select status, expires_at into c.status,c.expires_at from stripe_sandbox.checkouts where id=attempt for update;
  select recorded.disposition into disposition from stripe_sandbox.charges recorded where recorded.id=charge
    and recorded.checkout_id=attempt and recorded.intent_id=payment_intent and recorded.gross=cents
    and recorded.currency=captured_currency;
  if found then return disposition; end if;
  if exists (select from stripe_sandbox.charges where id=charge) then return 'conflict'; end if;
  if c.amount<>cents or captured_currency<>s.currency then disposition:='review';
  elsif c.status not in ('creating','open') or c.expires_at<=clock_timestamp() or exists (
    select from stripe_sandbox.charges paid where paid.booking_id=s.booking_id and paid.phase=c.phase and paid.disposition='accepted'
  ) then disposition:='refund_due';
  elsif c.phase='balance' then
    disposition:=case when r.status='completed' then 'accepted' else 'refund_due' end;
  elsif r.status='awaiting_confirmation' and r.pending_quote_id=s.quote_id
    and not exists (select from public.businesses where id=r.business_id and status='suspended') then
    perform set_config('request.jwt.claims',jsonb_build_object('sub',s.customer_id)::text,true);
    confirmed:=booking_engine.quote_accept_without_payment_gate(s.booking_id,s.quote_id);
    disposition:=case when confirmed is not null then 'accepted' else 'refund_due' end;
  elsif c.phase='deposit' and r.status='confirmed' and exists (
      select from public.bookings b where b.id=s.booking_id and b.active_quote_id=s.quote_id
    )
    and not trust_ops.financial_hold(s.booking_id)
    and not exists (select from public.businesses where id=r.business_id and status='suspended') then
    disposition:='accepted';
  else disposition:='refund_due';
  end if;
  insert into stripe_sandbox.charges (id,intent_id,checkout_id,booking_id,phase,gross,currency,disposition)
    values (charge,payment_intent,attempt,s.booking_id,c.phase,cents,captured_currency,disposition);
  if disposition='accepted' then update stripe_sandbox.checkouts set status='captured' where id=attempt;
  elsif disposition='review' then update stripe_sandbox.checkouts set status='review' where id=attempt and status<>'captured';
  elsif disposition='refund_due' then
    update stripe_sandbox.checkouts set status='expired' where id=attempt and status in ('creating','open');
    if merchant is null then
      insert into stripe_sandbox.jobs (operation,operation_key,input)
        values ('refund','refund:'||charge,jsonb_build_object('charge',charge,'amount',cents,'reason','late_or_duplicate_capture'))
        on conflict (operation_key) do nothing;
    end if;
  end if;
  return disposition;
end;
$$;

create or replace function stripe_sandbox.apply_capture(attempt uuid, payment_intent text, charge text, cents integer, captured_currency text)
returns text language sql security definer set search_path='' as $$
  select stripe_sandbox.apply_owned_capture(attempt,payment_intent,charge,cents,captured_currency,null);
$$;

create or replace function stripe_sandbox.prepare_checkout(actor uuid, wanted uuid, wanted_quote uuid, installment text)
returns uuid language sql security definer set search_path='' as $$
  select stripe_sandbox.prepare_checkout(actor,wanted,wanted_quote,installment,null);
$$;

revoke all on function stripe_sandbox.preserve_legacy_seller(),stripe_sandbox.pin_legacy_snapshot(),stripe_sandbox.reject_route_change(),
  stripe_sandbox.apply_owned_capture(uuid,text,text,integer,text,text),stripe_sandbox.prepare_checkout(uuid,uuid,uuid,text,text),
  stripe_sandbox.first_acquisition(uuid) from public,anon,authenticated,service_role;
grant execute on function stripe_sandbox.apply_owned_capture(uuid,text,text,integer,text,text),
  stripe_sandbox.prepare_checkout(uuid,uuid,uuid,text,text),stripe_sandbox.first_acquisition(uuid)
  to beauty_sandbox_worker;
