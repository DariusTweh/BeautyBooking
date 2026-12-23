-- E2 group payment planning. The private schema is deliberately outside PostgREST.
create schema group_pay;
revoke all on schema group_pay from public, anon, authenticated, service_role;
grant usage on schema group_pay to authenticated, beauty_sandbox_worker;

alter table group_ops.quotes drop constraint quotes_protection_cents_check;
alter table group_ops.quotes add constraint quotes_protection_cents_check check (protection_cents in (1299,1999));
alter table group_ops.quotes drop constraint quotes_acquisition_source_check;
alter table group_ops.quotes add constraint quotes_acquisition_source_check check(acquisition_source in ('direct','trusted_marketplace'));
alter table group_ops.quotes drop constraint quotes_acquisition_cents_check;
alter table group_ops.quotes add constraint quotes_acquisition_cents_check check(acquisition_cents between 0 and 4000);
create function group_pay.protection_tier() returns trigger language plpgsql security definer set search_path='' as $$
declare count_guests integer;
begin
  select count(*) into count_guests from group_ops.guests where event_id=new.event_id and requested;
  new.protection_cents:=case when count_guests between 7 and 12 then 1999 else 1299 end;
  if exists(select from group_pay.marketplace_evidence evidence where evidence.event_id=new.event_id
      and evidence.qualified and not evidence.earlier_or_direct_relationship and not evidence.disputed)
    and not exists(select from group_ops.events current_event join public.booking_requests prior
      on prior.business_id=current_event.business_id and prior.customer_id=current_event.organizer_id
      where current_event.id=new.event_id and prior.status='completed')
    and not exists(select from group_ops.events current_event join group_ops.events prior
      on prior.business_id=current_event.business_id and prior.organizer_id=current_event.organizer_id
      where current_event.id=new.event_id and prior.id<>new.event_id and prior.status='completed') then
    new.acquisition_source:='trusted_marketplace';
    new.acquisition_cents:=least(4000,((new.labor_cents::bigint*15+50)/100)::integer);
  else
    new.acquisition_source:='direct'; new.acquisition_cents:=0;
  end if;
  return new;
end $$;
create trigger group_protection_tier before insert on group_ops.quotes
for each row execute function group_pay.protection_tier();

create table group_pay.settings (
  business_id uuid primary key references public.businesses,
  payment_minutes integer not null default 1440 check(payment_minutes between 30 and 4320)
);
create table group_pay.plans (
  quote_id uuid primary key references group_ops.quotes,
  event_id uuid not null references group_ops.events,
  mode text not null default 'organizer' check(mode in ('organizer','guests')),
  deadline timestamptz not null,
  state text not null default 'provisional' check(state in ('provisional','confirmed','review','expired','cancelled','superseded')),
  created_at timestamptz not null default clock_timestamp(),
  unique(event_id,quote_id)
);
create index group_plan_event on group_pay.plans(event_id,created_at desc);
create table group_pay.obligations (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references group_pay.plans,
  guest_id uuid,
  phase text not null check(phase in ('deposit','balance','protection')),
  cents integer not null check(cents>=0),
  foreign key(quote_id,guest_id) references group_ops.quote_items(quote_id,guest_id),
  check ((guest_id is null)=(phase='protection'))
);
create unique index group_obligation_line on group_pay.obligations(quote_id,coalesce(guest_id,'00000000-0000-0000-0000-000000000000'::uuid),phase);
create unique index group_one_fee_obligation on group_pay.obligations(quote_id) where phase='protection';
create table group_pay.coverage (
  event_id uuid not null references group_ops.events,
  guest_id uuid not null references group_ops.guests,
  authorized_by uuid not null references auth.users,
  authorized_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  primary key(event_id,guest_id)
);
create table group_pay.completions (
  event_id uuid not null references group_ops.events,
  guest_id uuid not null references group_ops.guests,
  quote_id uuid not null references group_ops.quotes,
  actor_id uuid not null references auth.users,
  completed_at timestamptz not null default clock_timestamp(),
  primary key(event_id,guest_id),
  foreign key(quote_id,guest_id) references group_ops.quote_items(quote_id,guest_id)
);
create table group_pay.checkouts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references group_ops.events,
  quote_id uuid not null references group_pay.plans,
  payer_id uuid not null references auth.users,
  phase text not null check(phase in ('deposit','balance')),
  cents integer not null check(cents>=50),
  expires_at timestamptz not null,
  session_id text unique,
  state text not null default 'creating' check(state in ('creating','open','expired','captured','refund_due','review')),
  created_at timestamptz not null default clock_timestamp()
);
create index group_checkout_event on group_pay.checkouts(event_id,created_at desc);
create table group_pay.checkout_lines (
  checkout_id uuid not null references group_pay.checkouts,
  guest_id uuid,
  phase text not null check(phase in ('deposit','balance','protection')),
  cents integer not null check(cents>0),
  check((guest_id is null)=(phase='protection'))
);
create unique index group_checkout_line_key on group_pay.checkout_lines(checkout_id,coalesce(guest_id,'00000000-0000-0000-0000-000000000000'::uuid),phase);
create table group_pay.charges (
  id text primary key check(id ~ '^ch_[A-Za-z0-9]+$'),
  checkout_id uuid not null unique references group_pay.checkouts,
  intent_id text not null unique,
  cents integer not null check(cents>=50),
  disposition text not null check(disposition in ('accepted','refund_due','review')),
  balance_transaction text,
  fee_cents integer check(fee_cents>=0),
  net_cents integer,
  availability text check(availability in ('pending','available')),
  available_at timestamptz,
  refunded_cents integer not null default 0 check(refunded_cents>=0),
  disputed_cents integer not null default 0 check(disputed_cents>=0),
  recorded_at timestamptz not null default clock_timestamp(),
  check(fee_cents is null or cents-fee_cents=net_cents),
  check(refunded_cents+disputed_cents<=cents)
);
create table group_pay.allocations (
  charge_id text not null references group_pay.charges,
  event_id uuid not null references group_ops.events,
  guest_id uuid,
  phase text not null check(phase in ('deposit','balance','protection')),
  payer_id uuid not null references auth.users,
  cents integer not null check(cents>0),
  check((guest_id is null)=(phase='protection'))
);
create unique index group_allocation_line on group_pay.allocations(charge_id,coalesce(guest_id,'00000000-0000-0000-0000-000000000000'::uuid),phase);
create index group_allocation_event on group_pay.allocations(event_id,guest_id,phase);
create table group_pay.refunds (
  id text primary key,
  charge_id text not null references group_pay.charges,
  cents integer not null check(cents>0),
  status text not null,
  balance_transaction text,
  created_at timestamptz not null default clock_timestamp()
);
create table group_pay.disputes (
  id text primary key,
  charge_id text not null references group_pay.charges,
  cents integer not null check(cents>0),
  status text not null,
  created_at timestamptz not null default clock_timestamp()
);
create table group_pay.transfers (
  id uuid primary key default gen_random_uuid(),
  charge_id text not null references group_pay.charges,
  guest_id uuid not null references group_ops.guests,
  business_id uuid not null references stripe_sandbox.sellers,
  cents integer not null check(cents>=0),
  commission_cents integer not null default 0 check(commission_cents>=0),
  provider_id text unique,
  reversed_cents integer not null default 0 check(reversed_cents between 0 and cents),
  connected_available boolean not null default false,
  status text not null default 'queued' check(status in ('queued','submitted','review')),
  started_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique(charge_id,guest_id)
);
create table group_pay.acquisition (
  event_id uuid primary key references group_ops.events,
  cents integer not null check(cents between 0 and 4000),
  source text not null,
  assessed_at timestamptz not null default clock_timestamp()
);
create table group_pay.marketplace_evidence (
  event_id uuid primary key references group_ops.events,
  introduction_reference text not null unique check(char_length(introduction_reference) between 1 and 200),
  qualified boolean not null default false,
  earlier_or_direct_relationship boolean not null default true,
  disputed boolean not null default false,
  recorded_at timestamptz not null default clock_timestamp()
);
create table group_pay.inbox (
  event_id text primary key,
  kind text not null,
  object_id text not null,
  processed_at timestamptz,
  last_error text,
  received_at timestamptz not null default clock_timestamp()
);
create table group_pay.refund_jobs (
  id uuid primary key default gen_random_uuid(),
  charge_id text not null references group_pay.charges,
  cents integer not null check(cents>0),
  reason text not null check(reason in ('expired_checkout','approved_adjustment','event_cancelled')),
  status text not null default 'queued' check(status in ('queued','submitted','review')),
  provider_id text unique,
  started_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique(charge_id,reason)
);
create table stripe_sandbox.group_payout_allocations (
  payout_job uuid not null references stripe_sandbox.payouts,
  transfer_id uuid not null references group_pay.transfers,
  cents integer not null check(cents>0),
  primary key(payout_job,transfer_id)
);
alter table stripe_sandbox.group_payout_allocations enable row level security;
revoke all on stripe_sandbox.group_payout_allocations from public,anon,authenticated,service_role;
grant select,insert on stripe_sandbox.group_payout_allocations to beauty_sandbox_worker;

do $$ declare item record; begin
  for item in select tablename from pg_tables where schemaname='group_pay' loop
    execute format('alter table group_pay.%I enable row level security',item.tablename);
    execute format('revoke all on group_pay.%I from public,anon,authenticated,service_role',item.tablename);
  end loop;
end $$;

create function group_pay.plan_accepted() returns trigger language plpgsql security definer set search_path='' as $$
declare deadline_at timestamptz; item record; prior group_pay.plans; q group_ops.quotes; service integer; deposit integer;
begin
  if new.accepted_quote is not distinct from old.accepted_quote then
    if new.status='cancelled' and old.status is distinct from 'cancelled' then
      update group_pay.plans set state='cancelled' where event_id=new.id and state in ('provisional','confirmed','review');
    end if;
    return new;
  end if;
  if not exists(select from stripe_sandbox.sellers where business_id=new.business_id and active and paused_reason is null) then
    return new;
  end if;
  select * into q from group_ops.quotes where id=new.accepted_quote;
  select * into prior from group_pay.plans where event_id=new.id and state in ('provisional','confirmed','review') order by created_at desc limit 1;
  update group_pay.plans set state='superseded' where event_id=new.id and state in ('provisional','confirmed','review');
  deadline_at:=least(q.starts_at-interval '1 hour',clock_timestamp()+make_interval(mins=>coalesce(
    (select payment_minutes from group_pay.settings where business_id=new.business_id),1440)));
  insert into group_pay.plans(quote_id,event_id,mode,deadline,state)
    values(q.id,new.id,coalesce(prior.mode,'organizer'),deadline_at,
      case when deadline_at<=clock_timestamp() then 'review' else 'provisional' end);
  for item in select * from group_ops.quote_items where quote_id=q.id loop
    service:=item.labor_cents+item.materials_cents;
    deposit:=least(5000,service);
    insert into group_pay.obligations(quote_id,guest_id,phase,cents) values
      (q.id,item.guest_id,'deposit',deposit),(q.id,item.guest_id,'balance',service-deposit);
  end loop;
  insert into group_pay.obligations(quote_id,guest_id,phase,cents) values(q.id,null,'protection',q.protection_cents);
  return new;
end $$;
create trigger group_payment_plan after update of accepted_quote,status on group_ops.events
for each row execute function group_pay.plan_accepted();

create function group_pay.paid(wanted uuid, place uuid, installment text) returns integer
language sql stable set search_path='' as $$
  select coalesce(sum(a.cents),0)::integer from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
  where a.event_id=wanted and a.guest_id is not distinct from place and a.phase=installment and c.disposition='accepted';
$$;

create function group_pay.assess_acquisition(wanted uuid) returns integer language plpgsql security definer set search_path='' as $$
declare e group_ops.events; q group_ops.quotes;
begin
  select * into e from group_ops.events where id=wanted;
  select * into q from group_ops.quotes where id=e.accepted_quote;
  if e.id is null or q.id is null then return 0; end if;
  insert into group_pay.acquisition(event_id,cents,source)
    values(wanted,q.acquisition_cents,q.acquisition_source) on conflict(event_id) do nothing;
  return (select cents from group_pay.acquisition where event_id=wanted);
end $$;

create function group_pay.refresh(wanted uuid) returns void language plpgsql security definer set search_path='' as $$
declare p group_pay.plans; missing integer;
begin
  select * into p from group_pay.plans where event_id=wanted and state in ('provisional','confirmed','review') order by created_at desc limit 1 for update;
  if p.quote_id is null then return; end if;
  select count(*) into missing from group_pay.obligations o where o.quote_id=p.quote_id and o.phase in ('deposit','protection')
    and o.cents>group_pay.paid(p.event_id,o.guest_id,o.phase);
  if missing=0 then update group_pay.plans set state='confirmed' where quote_id=p.quote_id and state='provisional'; end if;
end $$;

create function group_pay.configure(wanted uuid, selected text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p group_pay.plans; e group_ops.events; actor uuid:=booking_engine.actor();
begin
  select * into e from group_ops.events where id=wanted for update;
  if e.organizer_id is distinct from actor or selected not in ('organizer','guests') then raise exception 'Unavailable payment option.' using errcode='42501'; end if;
  select * into p from group_pay.plans where quote_id=e.accepted_quote for update;
  if p.quote_id is null or p.state<>'provisional' or p.deadline<=clock_timestamp() or
    exists(select from group_pay.charges c join group_pay.checkouts ck on ck.id=c.checkout_id where ck.event_id=wanted and c.disposition='accepted') or
    exists(select from group_pay.checkouts where event_id=wanted and state in ('creating','open')) then
    raise exception 'Payment mode can no longer change.' using errcode='22023';
  end if;
  update group_pay.plans set mode=selected where quote_id=p.quote_id;
  return jsonb_build_object('mode',selected);
end $$;

create function group_pay.cover(wanted uuid, place uuid, enabled boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e group_ops.events; p group_pay.plans; actor uuid:=booking_engine.actor();
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  if e.organizer_id is distinct from actor or p.mode<>'guests' or p.state<>'provisional' or p.deadline<=clock_timestamp() or
    not exists(select from group_pay.obligations where quote_id=p.quote_id and guest_id=place and phase='deposit') then
    raise exception 'Unpaid place unavailable.' using errcode='42501';
  end if;
  if enabled then
    insert into group_pay.coverage(event_id,guest_id,authorized_by,revoked_at) values(wanted,place,actor,null)
      on conflict(event_id,guest_id) do update set authorized_at=clock_timestamp(),revoked_at=null;
  else
    update group_pay.coverage set revoked_at=clock_timestamp() where event_id=wanted and guest_id=place;
  end if;
  return jsonb_build_object('covered',enabled);
end $$;

create function group_pay.complete_place(wanted uuid, place uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e group_ops.events; p group_pay.plans; actor uuid:=booking_engine.actor(); item group_ops.quote_items;
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  select * into item from group_ops.quote_items where quote_id=e.accepted_quote and guest_id=place;
  if not exists(select from public.businesses where id=e.business_id and owner_id=actor) or p.state<>'confirmed' or
    item.guest_id is null or item.ends_at>clock_timestamp() or e.status<>'confirmed' then
    raise exception 'This place cannot be marked complete.' using errcode='42501';
  end if;
  insert into group_pay.completions(event_id,guest_id,quote_id,actor_id) values(wanted,place,p.quote_id,actor)
    on conflict(event_id,guest_id) do nothing;
  return jsonb_build_object('completed',true);
end $$;

create function group_pay.read(wanted uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans; role_name text; own_guest uuid;
begin
  select * into e from group_ops.events where id=wanted;
  role_name:=group_ops.role_for(e,actor);
  if role_name is null then return null; end if;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  if role_name='guest' then select id into own_guest from group_ops.guests where event_id=wanted and guest_user=actor; end if;
  return jsonb_build_object('mode',p.mode,'state',p.state,'deadline',p.deadline,
    'fee',case when role_name='guest' then null else (select cents from group_pay.obligations where quote_id=p.quote_id and phase='protection') end,
    'feePaid',case when role_name='guest' then null else group_pay.paid(wanted,null,'protection') end,
    'guests',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,
      'deposit',o.cents,'depositPaid',group_pay.paid(wanted,g.id,'deposit'),
      'balance',(select cents from group_pay.obligations where quote_id=p.quote_id and guest_id=g.id and phase='balance'),
      'balancePaid',group_pay.paid(wanted,g.id,'balance'),
      'completed',exists(select from group_pay.completions where event_id=wanted and guest_id=g.id),
      'covered',exists(select from group_pay.coverage where event_id=wanted and guest_id=g.id and revoked_at is null)) order by i.position)
      from group_ops.quote_items i join group_ops.guests g on g.id=i.guest_id
      join group_pay.obligations o on o.quote_id=i.quote_id and o.guest_id=i.guest_id and o.phase='deposit'
      where i.quote_id=p.quote_id and (role_name<>'guest' or g.id=own_guest)),'[]'::jsonb));
end $$;

revoke execute on all functions in schema group_pay from public,anon,authenticated,service_role;
grant execute on function group_pay.configure(uuid,text),group_pay.cover(uuid,uuid,boolean),group_pay.complete_place(uuid,uuid),group_pay.read(uuid) to authenticated;
create function public.group_payment_read(wanted uuid) returns jsonb language sql set search_path='' as $$ select group_pay.read(wanted) $$;
create function public.group_payment_configure(wanted uuid,selected text) returns jsonb language sql set search_path='' as $$ select group_pay.configure(wanted,selected) $$;
create function public.group_payment_cover(wanted uuid,place uuid,enabled boolean) returns jsonb language sql set search_path='' as $$ select group_pay.cover(wanted,place,enabled) $$;
create function public.group_payment_complete(wanted uuid,place uuid) returns jsonb language sql set search_path='' as $$ select group_pay.complete_place(wanted,place) $$;
revoke execute on function public.group_payment_read(uuid),public.group_payment_configure(uuid,text),public.group_payment_cover(uuid,uuid,boolean),public.group_payment_complete(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.group_payment_read(uuid),public.group_payment_configure(uuid,text),public.group_payment_cover(uuid,uuid,boolean),public.group_payment_complete(uuid,uuid) to authenticated;

create function group_pay.prepare_checkout(wanted uuid, installment text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans; g group_ops.guests;
  previous group_pay.checkouts; created uuid; item record; due integer; total integer:=0; allowed boolean;
begin
  if installment not in ('deposit','balance') then raise exception 'Invalid installment.' using errcode='22023'; end if;
  select * into e from group_ops.events where id=wanted for update;
  select * into p from group_pay.plans where quote_id=e.accepted_quote for update;
  if p.quote_id is null or p.deadline<=clock_timestamp() or e.status not in ('confirmed','completed') or
    not ((installment='deposit' and p.state='provisional') or (installment='balance' and p.state='confirmed')) then
    raise exception 'The group payment window is closed.' using errcode='22023';
  end if;
  if not exists(select from stripe_sandbox.sellers s where s.business_id=e.business_id and s.active and s.paused_reason is null) then
    raise exception 'This professional is not ready for sandbox payments.' using errcode='22023';
  end if;
  if actor is distinct from e.organizer_id then
    select * into g from group_ops.guests where event_id=wanted and guest_user=actor;
    if p.mode<>'guests' or g.id is null then raise exception 'Payment access denied.' using errcode='42501'; end if;
  end if;
  select * into previous from group_pay.checkouts where event_id=wanted and quote_id=p.quote_id and payer_id=actor
    and phase=installment and state in ('creating','open') and expires_at>clock_timestamp()
    order by created_at desc limit 1;
  if previous.id is not null then return jsonb_build_object('id',previous.id,'cents',previous.cents,'expiresAt',previous.expires_at); end if;
  insert into group_pay.checkouts(event_id,quote_id,payer_id,phase,cents,expires_at)
    values(wanted,p.quote_id,actor,installment,50,least(p.deadline,clock_timestamp()+interval '15 minutes')) returning id into created;
  for item in select * from group_pay.obligations where quote_id=p.quote_id and
    (phase=installment or (installment='deposit' and phase='protection')) order by guest_id nulls first loop
    allowed:=case when item.phase='protection' then actor=e.organizer_id
      when p.mode='organizer' then actor=e.organizer_id
      when actor=e.organizer_id then exists(select from group_pay.coverage c where c.event_id=wanted and c.guest_id=item.guest_id and c.revoked_at is null)
      else item.guest_id=g.id end;
    if not allowed then continue; end if;
    if installment='balance' and item.guest_id is not null and not exists(
      select from group_pay.completions c where c.event_id=wanted and c.guest_id=item.guest_id) then continue; end if;
    due:=greatest(item.cents-group_pay.paid(wanted,item.guest_id,item.phase),0);
    if due>0 then
      insert into group_pay.checkout_lines(checkout_id,guest_id,phase,cents) values(created,item.guest_id,item.phase,due);
      total:=total+due;
    end if;
  end loop;
  if total<50 then raise exception 'No eligible installment of at least 50 cents is due.' using errcode='22023'; end if;
  update group_pay.checkouts set cents=total where id=created;
  return jsonb_build_object('id',created,'cents',total,'expiresAt',(select expires_at from group_pay.checkouts where id=created));
end $$;

create function group_pay.apply_capture(wanted uuid,session text,intent text,charge text,gross integer) returns text
language plpgsql security definer set search_path='' as $$
declare ck group_pay.checkouts; p group_pay.plans; e group_ops.events; allocation integer;
begin
  select * into ck from group_pay.checkouts where id=wanted for update;
  if ck.id is null or ck.cents<>gross or ck.session_id is distinct from session or ck.state not in ('open','captured','expired','review') then
    raise exception 'Provider capture differs from the frozen checkout.' using errcode='22023';
  end if;
  if exists(select from group_pay.charges where id=charge and (checkout_id<>wanted or cents<>gross or intent_id<>intent)) then
    raise exception 'Conflicting charge identity.' using errcode='22023';
  end if;
  if exists(select from group_pay.charges where id=charge) then return (select disposition from group_pay.charges where id=charge); end if;
  select * into e from group_ops.events where id=ck.event_id for update;
  select * into p from group_pay.plans where quote_id=ck.quote_id for update;
  select coalesce(sum(cents),0)::integer into allocation from group_pay.checkout_lines where checkout_id=wanted;
  if allocation<>gross then raise exception 'Checkout lines do not reconcile.' using errcode='22023'; end if;
  if ck.state='expired' or ck.expires_at<=clock_timestamp() or e.accepted_quote is distinct from ck.quote_id or
    p.state not in ('provisional','confirmed') or p.deadline<=clock_timestamp() or e.status in ('cancelled','declined') then
    insert into group_pay.charges(id,checkout_id,intent_id,cents,disposition) values(charge,wanted,intent,gross,'refund_due');
    update group_pay.checkouts set state='refund_due' where id=wanted;
    return 'refund_due';
  end if;
  if exists(select from group_pay.checkout_lines l where l.checkout_id=wanted and
    l.cents>greatest((select cents from group_pay.obligations o where o.quote_id=ck.quote_id
      and o.guest_id is not distinct from l.guest_id and o.phase=l.phase)-group_pay.paid(ck.event_id,l.guest_id,l.phase),0)) then
    insert into group_pay.charges(id,checkout_id,intent_id,cents,disposition) values(charge,wanted,intent,gross,'refund_due');
    update group_pay.checkouts set state='refund_due' where id=wanted;
    return 'refund_due';
  end if;
  insert into group_pay.charges(id,checkout_id,intent_id,cents,disposition) values(charge,wanted,intent,gross,'accepted');
  insert into group_pay.allocations(charge_id,event_id,guest_id,phase,payer_id,cents)
    select charge,ck.event_id,guest_id,phase,ck.payer_id,cents from group_pay.checkout_lines where checkout_id=wanted;
  update group_pay.checkouts set state='captured' where id=wanted;
  perform group_pay.refresh(ck.event_id);
  return 'accepted';
end $$;

create function group_pay.expire_deadlines() returns integer language plpgsql security definer set search_path='' as $$
declare item record; paid_count integer; handled integer:=0;
begin
  for item in select p.quote_id,p.event_id from group_pay.plans p where p.state='provisional' and p.deadline<=clock_timestamp()
    for update skip locked loop
    select count(*) into paid_count from group_pay.charges c join group_pay.checkouts ck on ck.id=c.checkout_id
      where ck.event_id=item.event_id and c.disposition='accepted';
    update group_pay.plans set state=case when paid_count>0 then 'review' else 'expired' end where quote_id=item.quote_id;
    update group_ops.reservations set status='released' where event_id=item.event_id and quote_id=item.quote_id and status='confirmed';
    handled:=handled+1;
  end loop;
  return handled;
end $$;

create function public.group_payment_prepare(wanted uuid,installment text) returns jsonb language sql set search_path='' as $$ select group_pay.prepare_checkout(wanted,installment) $$;
revoke execute on function public.group_payment_prepare(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.group_payment_prepare(uuid,text) to authenticated;
revoke execute on function group_pay.prepare_checkout(uuid,text),group_pay.apply_capture(uuid,text,text,text,integer),group_pay.expire_deadlines() from public,anon,authenticated,service_role;
grant execute on function group_pay.prepare_checkout(uuid,text) to authenticated;
grant execute on function group_pay.apply_capture(uuid,text,text,text,integer),group_pay.expire_deadlines() to beauty_sandbox_worker;
revoke execute on function group_pay.assess_acquisition(uuid) from public,anon,authenticated,service_role;
grant execute on function group_pay.assess_acquisition(uuid) to beauty_sandbox_worker;
grant select on all tables in schema group_pay to beauty_sandbox_worker;
grant usage on schema group_ops to beauty_sandbox_worker;
grant select on group_ops.events,group_ops.quotes,group_ops.quote_items,group_ops.guests,group_ops.reservations to beauty_sandbox_worker;
grant update(session_id,state) on group_pay.checkouts to beauty_sandbox_worker;
grant update(balance_transaction,fee_cents,net_cents,availability,available_at,refunded_cents,disputed_cents) on group_pay.charges to beauty_sandbox_worker;
grant insert,update on group_pay.inbox,group_pay.refunds,group_pay.disputes,group_pay.transfers,group_pay.refund_jobs to beauty_sandbox_worker;
do $$ declare item record; begin
  for item in select tablename from pg_tables where schemaname='group_pay' loop
    execute format('create policy e2_worker on group_pay.%I for all to beauty_sandbox_worker using (true) with check (true)',item.tablename);
  end loop;
  for item in select unnest(array['events','quotes','quote_items','guests','reservations']) as tablename loop
    execute format('create policy e2_worker_read on group_ops.%I for select to beauty_sandbox_worker using (true)',item.tablename);
  end loop;
end $$;
create policy e2_worker on stripe_sandbox.group_payout_allocations for all to beauty_sandbox_worker using (true) with check (true);
