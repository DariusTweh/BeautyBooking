-- Enrollment is explicitly limited by the application sandbox allowlist. Pin
-- the chosen merchant on the first quote so later enrollment cannot move it.
create table group_pay.direct_merchants (
  business_id uuid primary key,
  account_id text not null,
  foreign key (business_id,account_id) references stripe_sandbox.merchant_accounts(business_id,account_id)
);
alter table group_pay.direct_merchants enable row level security;
revoke all on group_pay.direct_merchants from public, anon, authenticated, service_role;

create function group_pay.v1_fee(participants integer) returns integer
language sql immutable strict set search_path='' as $$
  select least(participants * 249,999) where participants between 2 and 10;
$$;

alter table group_ops.quotes add column merchant_account_id text references stripe_sandbox.merchant_accounts(account_id);
alter table group_ops.quotes drop constraint quotes_protection_cents_check;
alter table group_ops.quotes add constraint quotes_protection_cents_check check (
  (merchant_account_id is null and protection_cents in (1299,1999))
  or (merchant_account_id is not null and protection_cents in (498,747,996,999) and acquisition_cents=0)
);

alter table group_pay.obligations add column booking_fee_cents integer not null default 0
  check (booking_fee_cents between 0 and 249 and (phase='deposit' or booking_fee_cents=0));
alter table group_pay.checkout_lines add column booking_fee_cents integer not null default 0
  check (booking_fee_cents between 0 and 249 and (phase='deposit' or booking_fee_cents=0));
alter table group_pay.allocations add column booking_fee_cents integer not null default 0
  check (booking_fee_cents between 0 and 249 and (phase='deposit' or booking_fee_cents=0));

alter table group_pay.checkout_lines drop constraint checkout_lines_cents_check;
alter table group_pay.checkout_lines add constraint checkout_lines_cents_check check(cents>=0 and cents+booking_fee_cents>0);
alter table group_pay.allocations drop constraint allocations_cents_check;
alter table group_pay.allocations add constraint allocations_cents_check check(cents>=0 and cents+booking_fee_cents>0);

create function group_pay.fee_paid(wanted uuid, place uuid) returns integer
language sql stable set search_path='' as $$
  select coalesce(sum(a.booking_fee_cents),0)::integer
  from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
  where a.event_id=wanted and a.guest_id=place and c.disposition='accepted';
$$;
revoke execute on function group_pay.v1_fee(integer),group_pay.fee_paid(uuid,uuid) from public, anon, authenticated, service_role;

create table group_pay.application_fees (
  id text primary key,
  charge_id text not null unique references group_pay.charges(id),
  owner_account_id text not null references stripe_sandbox.merchant_accounts(account_id),
  cents integer not null check(cents between 1 and 999),
  refunded_cents integer not null check(refunded_cents between 0 and cents)
);
alter table group_pay.application_fees enable row level security;
revoke all on group_pay.application_fees from public, anon, authenticated, service_role;
grant select, insert on group_pay.application_fees to beauty_sandbox_worker;
grant update(refunded_cents) on group_pay.application_fees to beauty_sandbox_worker;
create policy worker_pay_fees on group_pay.application_fees for all to beauty_sandbox_worker using(true) with check(true);

alter table group_pay.coverage add column principal_limit integer check(principal_limit between 1 and 5000);
alter table group_pay.coverage add column includes_fee boolean not null default true;
alter table group_pay.coverage add column includes_balance boolean not null default true;

create table group_pay.representatives (
  event_id uuid not null,
  guest_id uuid not null,
  actor_id uuid not null references auth.users(id),
  authority text not null check(authority in ('self','organizer_managed','guardian')),
  attested_at timestamptz not null default clock_timestamp(),
  primary key(event_id,guest_id),
  foreign key(event_id,guest_id) references group_ops.guests(event_id,id)
);
create unique index group_one_organizer_place on group_pay.representatives(event_id) where authority='self';
create table group_pay.quote_consents (
  quote_id uuid not null,
  guest_id uuid not null,
  actor_id uuid not null references auth.users(id),
  authority text not null check(authority in ('self','organizer_managed','guardian')),
  accepted_at timestamptz not null default clock_timestamp(),
  primary key(quote_id,guest_id),
  foreign key(quote_id,guest_id) references group_ops.quote_items(quote_id,guest_id)
);
alter table group_pay.representatives enable row level security;
alter table group_pay.quote_consents enable row level security;
revoke all on group_pay.representatives,group_pay.quote_consents from public,anon,authenticated,service_role;
create trigger group_quote_consent_immutable before update or delete on group_pay.quote_consents
for each row execute function group_ops.immutable();

create function group_pay.guard_represented_invitation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from group_pay.representatives where guest_id=new.guest_id) then
    raise exception 'This place already has an authorized representative.' using errcode='42501';
  end if;
  return new;
end $$;
create trigger represented_place_invitation before insert or update of token_hash on group_ops.guest_links
for each row execute function group_pay.guard_represented_invitation();
revoke execute on function group_pay.guard_represented_invitation() from public,anon,authenticated,service_role;

create function group_pay.attest(wanted uuid, place uuid, authority text) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events;
begin
  select * into e from group_ops.events where id=wanted for update;
  if e.organizer_id is distinct from actor or authority is null or authority not in ('self','organizer_managed','guardian') or
    e.status not in ('requested','confirmed') or not exists(
      select from group_ops.guests g where g.id=place and g.event_id=e.id and g.requested and g.guest_user is null
      and not exists(select from group_ops.guest_links l where l.guest_id=g.id and l.revoked_at is null and l.expires_at>clock_timestamp())
    ) or exists(select from group_pay.quote_consents c join group_ops.quotes q on q.id=c.quote_id
      where q.event_id=wanted and c.guest_id=place) then
    raise exception 'Organizer authority is unavailable for this place.' using errcode='42501';
  end if;
  insert into group_pay.representatives(event_id,guest_id,actor_id,authority) values(wanted,place,actor,authority)
    on conflict(event_id,guest_id) do update set authority=excluded.authority,attested_at=clock_timestamp();
  return true;
end $$;

create function group_pay.consent(wanted uuid, quote uuid, place uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; agreed text;
begin
  select * into e from group_ops.events where id=wanted for update;
  if e.accepted_quote is distinct from quote or e.status<>'confirmed' or not exists(
    select from group_ops.quote_items i join group_ops.quotes q on q.id=i.quote_id
    where i.quote_id=quote and i.guest_id=place and i.starts_at>clock_timestamp() and q.merchant_account_id is not null
  ) then raise exception 'This quote is unavailable.' using errcode='42501'; end if;
  select case when g.guest_user=actor then 'self'
    when g.guest_user is null and r.actor_id=actor then r.authority end into agreed
  from group_ops.guests g left join group_pay.representatives r on r.event_id=g.event_id and r.guest_id=g.id
  where g.id=place and g.event_id=wanted and g.requested;
  if agreed is null then raise exception 'You cannot accept another recipient’s terms.' using errcode='42501'; end if;
  insert into group_pay.quote_consents values(quote,place,actor,agreed,clock_timestamp()) on conflict do nothing;
  return true;
end $$;

create function group_pay.sponsor(wanted uuid, place uuid, principal integer, cover_fee boolean, cover_balance boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans;
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  if e.organizer_id is distinct from actor or p.mode<>'guests' or p.state<>'provisional' or p.deadline<=clock_timestamp() or
     (principal is not null and principal not between 1 and 5000) or not exists(
      select from group_pay.obligations o join group_ops.quotes q on q.id=o.quote_id
      where o.quote_id=p.quote_id and o.guest_id=place and o.phase='deposit' and q.merchant_account_id is not null
    ) or exists(select from group_pay.checkout_lines l join group_pay.checkouts k on k.id=l.checkout_id
      where k.event_id=wanted and k.payer_id=actor and k.state in ('creating','open','captured') and l.guest_id=place) then
    raise exception 'Sponsorship cannot be changed for this place.' using errcode='42501';
  end if;
  insert into group_pay.coverage(event_id,guest_id,authorized_by,principal_limit,includes_fee,includes_balance)
    values(wanted,place,actor,principal,cover_fee,cover_balance)
    on conflict(event_id,guest_id) do update set authorized_at=clock_timestamp(),revoked_at=null,
      principal_limit=excluded.principal_limit,includes_fee=excluded.includes_fee,includes_balance=excluded.includes_balance;
  return true;
end $$;

create function public.group_payment_attest(wanted uuid,place uuid,authority text) returns boolean
language sql set search_path='' as $$ select group_pay.attest(wanted,place,authority) $$;
create function public.group_payment_consent(wanted uuid,quote uuid,place uuid) returns boolean
language sql set search_path='' as $$ select group_pay.consent(wanted,quote,place) $$;
create function public.group_payment_sponsor(wanted uuid,place uuid,principal integer,cover_fee boolean,cover_balance boolean) returns boolean
language sql set search_path='' as $$ select group_pay.sponsor(wanted,place,principal,cover_fee,cover_balance) $$;
revoke execute on function group_pay.attest(uuid,uuid,text), group_pay.consent(uuid,uuid,uuid), group_pay.sponsor(uuid,uuid,integer,boolean,boolean),
  public.group_payment_attest(uuid,uuid,text),public.group_payment_consent(uuid,uuid,uuid),public.group_payment_sponsor(uuid,uuid,integer,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function group_pay.attest(uuid,uuid,text), group_pay.consent(uuid,uuid,uuid), group_pay.sponsor(uuid,uuid,integer,boolean,boolean),
  public.group_payment_attest(uuid,uuid,text),public.group_payment_consent(uuid,uuid,uuid),public.group_payment_sponsor(uuid,uuid,integer,boolean,boolean)
  to authenticated;

create or replace function group_ops.roster(event_id uuid, business_id uuid, guests jsonb, minimum integer) returns void
language plpgsql set search_path='' as $$
declare line record; item public.services; stored uuid; snapshot jsonb;
begin
  if jsonb_typeof(guests) is distinct from 'array' then raise exception 'Enter the guest roster.' using errcode='22023'; end if;
  if jsonb_array_length(guests) not between minimum and 12 or
     (jsonb_array_length(guests)>10 and not exists(
       select from group_ops.guests old where old.event_id=roster.event_id and old.position>10
     )) then
    raise exception 'Enter a valid number of guests.' using errcode='22023';
  end if;
  if exists(select from jsonb_array_elements(guests) x where coalesce(x->>'id','')<>''
    group by x->>'id' having count(*)>1) then raise exception 'Duplicate guest.' using errcode='22023'; end if;

  update group_ops.guests g set requested=false where g.event_id=roster.event_id and g.requested;
  for line in select x.value as guest,x.ordinality::integer as position from jsonb_array_elements(guests) with ordinality x loop
    select * into item from public.services s where s.id=(line.guest->>'service')::uuid and s.business_id=roster.business_id and s.active;
    if item.id is null then raise exception 'Select a service offered by this business.' using errcode='22023'; end if;
    snapshot:=jsonb_build_object('name',item.name,'labor',item.labor_cents,'materials',item.materials_cents,
      'duration',item.duration_minutes,'buffer',item.buffer_minutes);
    stored:=nullif(line.guest->>'id','')::uuid;
    if stored is null then
      insert into group_ops.guests(id,event_id,name,service_id,requested_service,position,organizer_intake)
        values(gen_random_uuid(),roster.event_id,group_ops.text_input(line.guest->>'name',80,true),item.id,snapshot,line.position,
          group_ops.text_input(line.guest->>'intake',1000));
    else
      update group_ops.guests g set name=group_ops.text_input(line.guest->>'name',80,true),service_id=item.id,
        requested_service=snapshot,position=line.position,organizer_intake=group_ops.text_input(line.guest->>'intake',1000),
        requested=true,cancellation_requested_at=null where g.id=stored and g.event_id=roster.event_id
        and g.cancellation_requested_at is null
        and (g.guest_user is null or g.name=group_ops.text_input(line.guest->>'name',80,true));
      if not found then raise exception 'This guest was removed, cancelled, or is linked to another name.' using errcode='22023'; end if;
    end if;
  end loop;
end;
$$;

create or replace function group_pay.protection_tier() returns trigger language plpgsql security definer set search_path='' as $$
declare count_guests integer;
begin
  select count(*) into count_guests from group_ops.guests where event_id=new.event_id and requested;
  select q.merchant_account_id into new.merchant_account_id
    from group_ops.quotes q where q.event_id=new.event_id order by q.version limit 1;
  if not found then
    select m.account_id into new.merchant_account_id from group_pay.direct_merchants m
    join group_ops.events e on e.business_id=m.business_id where e.id=new.event_id;
  end if;
  if new.merchant_account_id is not null then
    new.protection_cents:=group_pay.v1_fee(count_guests);
    if new.protection_cents is null then
      raise exception 'A direct-charge group must have 2 to 10 participants.' using errcode='22023';
    end if;
    new.acquisition_source:='direct';
    new.acquisition_cents:=0;
    return new;
  end if;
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

create or replace function group_pay.plan_accepted() returns trigger language plpgsql security definer set search_path='' as $$
declare deadline_at timestamptz; item record; prior group_pay.plans; q group_ops.quotes; service integer; deposit integer; participants integer; share integer;
begin
  if new.accepted_quote is not distinct from old.accepted_quote then
    if new.status='cancelled' and old.status is distinct from 'cancelled' then
      update group_pay.plans set state='cancelled' where event_id=new.id and state in ('provisional','confirmed','review');
    end if;
    return new;
  end if;
  select * into q from group_ops.quotes where id=new.accepted_quote;
  if q.merchant_account_id is null and not exists(
    select from stripe_sandbox.sellers where business_id=new.business_id and active and paused_reason is null
  ) then return new; end if;
  if q.merchant_account_id is not null and exists(
    select from group_pay.checkouts where event_id=new.id and state in ('creating','open','captured','refund_due','review')
  ) then
    raise exception 'This paid agreement needs payment review before changing its quote.' using errcode='22023';
  end if;
  select * into prior from group_pay.plans where event_id=new.id and state in ('provisional','confirmed','review') order by created_at desc limit 1;
  update group_pay.plans set state='superseded' where event_id=new.id and state in ('provisional','confirmed','review');
  deadline_at:=least(q.starts_at-interval '1 hour',clock_timestamp()+make_interval(mins=>coalesce(
    (select payment_minutes from group_pay.settings where business_id=new.business_id),1440)));
  insert into group_pay.plans(quote_id,event_id,mode,deadline,state)
    values(q.id,new.id,coalesce(prior.mode,'organizer'),deadline_at,
      case when deadline_at<=clock_timestamp() then 'review' else 'provisional' end);
  select count(*) into participants from group_ops.quote_items where quote_id=q.id;
  for item in select i.*,row_number() over(order by i.position,i.guest_id) as rank
    from group_ops.quote_items i where i.quote_id=q.id loop
    service:=item.labor_cents+item.materials_cents;
    deposit:=least(5000,service);
    share:=case when q.merchant_account_id is null then 0
      else q.protection_cents / participants + (item.rank<=q.protection_cents % participants)::integer end;
    insert into group_pay.obligations(quote_id,guest_id,phase,cents,booking_fee_cents) values
      (q.id,item.guest_id,'deposit',deposit,share),(q.id,item.guest_id,'balance',service-deposit,0);
  end loop;
  if q.merchant_account_id is null then
    insert into group_pay.obligations(quote_id,guest_id,phase,cents) values(q.id,null,'protection',q.protection_cents);
  end if;
  return new;
end $$;

create or replace function group_pay.refresh(wanted uuid) returns void language plpgsql security definer set search_path='' as $$
declare p group_pay.plans; missing integer;
begin
  select * into p from group_pay.plans where event_id=wanted and state in ('provisional','confirmed','review') order by created_at desc limit 1 for update;
  if p.quote_id is null then return; end if;
  select count(*) into missing from group_pay.obligations o where o.quote_id=p.quote_id and o.phase in ('deposit','protection')
    and (o.cents>group_pay.paid(p.event_id,o.guest_id,o.phase)
      or o.booking_fee_cents>group_pay.fee_paid(p.event_id,o.guest_id));
  if missing=0 then update group_pay.plans set state='confirmed' where quote_id=p.quote_id and state='provisional'; end if;
end $$;

create or replace function group_pay.prepare_checkout(wanted uuid, installment text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans; q group_ops.quotes; g group_ops.guests;
  previous group_pay.checkouts; created uuid; item record; due integer; fee_due integer; total integer:=0; allowed boolean; cutoff timestamptz;
  sponsor group_pay.coverage; sponsored integer;
begin
  if installment not in ('deposit','balance') then raise exception 'Invalid installment.' using errcode='22023'; end if;
  select * into e from group_ops.events where id=wanted for update;
  select * into p from group_pay.plans where quote_id=e.accepted_quote for update;
  select * into q from group_ops.quotes where id=e.accepted_quote;
  cutoff:=case when installment='deposit' then p.deadline else q.ends_at+interval '7 days' end;
  if p.quote_id is null or cutoff<=clock_timestamp() or e.status not in ('confirmed','completed') or
    not ((installment='deposit' and p.state='provisional') or (installment='balance' and p.state='confirmed')) then
    raise exception 'The group payment window is closed.' using errcode='22023';
  end if;
  if q.merchant_account_id is null and not exists(select from stripe_sandbox.sellers s where s.business_id=e.business_id and s.active and s.paused_reason is null) then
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
  if q.merchant_account_id is not null then
    -- An unbound attempt has never returned a Stripe URL to a customer.
    update group_pay.checkouts set state='expired' where event_id=wanted and state='creating'
      and session_id is null and expires_at<=clock_timestamp();
  end if;
  insert into group_pay.checkouts(event_id,quote_id,payer_id,phase,cents,expires_at)
    values(wanted,p.quote_id,actor,installment,50,least(cutoff,clock_timestamp()+interval '15 minutes')) returning id into created;
  for item in select * from group_pay.obligations where quote_id=p.quote_id and
    (phase=installment or (installment='deposit' and phase='protection')) order by guest_id nulls first loop
    allowed:=case when item.phase='protection' then actor=e.organizer_id
      when p.mode='organizer' then actor=e.organizer_id
      when actor=e.organizer_id then exists(select from group_pay.coverage c where c.event_id=wanted and c.guest_id=item.guest_id and c.revoked_at is null)
      else item.guest_id=g.id end;
    if not allowed then continue; end if;
    if q.merchant_account_id is not null and not exists(
      select from group_pay.quote_consents consent join group_ops.guests guest on guest.id=consent.guest_id
      where consent.quote_id=p.quote_id and consent.guest_id=item.guest_id and guest.requested
    ) then continue; end if;
    if installment='balance' and item.guest_id is not null and not exists(
      select from group_pay.completions c where c.event_id=wanted and c.guest_id=item.guest_id) then continue; end if;
    due:=greatest(item.cents-group_pay.paid(wanted,item.guest_id,item.phase),0);
    fee_due:=greatest(item.booking_fee_cents-group_pay.fee_paid(wanted,item.guest_id),0);
    if q.merchant_account_id is not null and actor=e.organizer_id and p.mode='guests' then
      select * into sponsor from group_pay.coverage where event_id=wanted and guest_id=item.guest_id and revoked_at is null;
      if installment='balance' and not sponsor.includes_balance then continue; end if;
      if installment='deposit' then
        if not sponsor.includes_fee then fee_due:=0; end if;
        if sponsor.principal_limit is not null then
          select coalesce(sum(a.cents),0)::int into sponsored from group_pay.allocations a
            join group_pay.charges c on c.id=a.charge_id
            where a.event_id=wanted and a.guest_id=item.guest_id and a.payer_id=actor
              and a.phase='deposit' and c.disposition='accepted';
          due:=least(due,greatest(sponsor.principal_limit-sponsored,0));
        end if;
      end if;
    end if;
    if due+fee_due>0 then
      if q.merchant_account_id is not null and exists(
        select from group_pay.checkout_lines l join group_pay.checkouts ck on ck.id=l.checkout_id
        where ck.event_id=wanted and ck.state in ('creating','open') and ck.id<>created
          and l.guest_id is not distinct from item.guest_id and l.phase=item.phase
      ) then raise exception 'Another checkout is reserving this obligation.' using errcode='22023'; end if;
      insert into group_pay.checkout_lines(checkout_id,guest_id,phase,cents,booking_fee_cents)
        values(created,item.guest_id,item.phase,due,fee_due);
      total:=total+due+fee_due;
    end if;
  end loop;
  if total<50 then raise exception 'No eligible installment of at least 50 cents is due.' using errcode='22023'; end if;
  update group_pay.checkouts set cents=total where id=created;
  return jsonb_build_object('id',created,'cents',total,'expiresAt',(select expires_at from group_pay.checkouts where id=created));
end $$;

create or replace function group_pay.apply_capture(wanted uuid,session text,intent text,charge text,gross integer) returns text
language plpgsql security definer set search_path='' as $$
declare ck group_pay.checkouts; p group_pay.plans; e group_ops.events; q group_ops.quotes; allocation integer;
begin
  -- Acquire locks in the same event, plan, attempt order as checkout.
  select * into ck from group_pay.checkouts where id=wanted;
  select * into e from group_ops.events where id=ck.event_id for update;
  select * into p from group_pay.plans where quote_id=ck.quote_id for update;
  select * into ck from group_pay.checkouts where id=wanted for update;
  if ck.id is null or ck.cents<>gross or ck.session_id is distinct from session or ck.state not in ('open','captured','expired','review') then
    raise exception 'Provider capture differs from the frozen checkout.' using errcode='22023';
  end if;
  if exists(select from group_pay.charges where id=charge and (checkout_id<>wanted or cents<>gross or intent_id<>intent)) then
    raise exception 'Conflicting charge identity.' using errcode='22023';
  end if;
  if exists(select from group_pay.charges where id=charge) then return (select disposition from group_pay.charges where id=charge); end if;
  select * into q from group_ops.quotes where id=ck.quote_id;
  select coalesce(sum(cents+booking_fee_cents),0)::integer into allocation from group_pay.checkout_lines where checkout_id=wanted;
  if allocation<>gross then raise exception 'Checkout lines do not reconcile.' using errcode='22023'; end if;
  if ck.state='expired' or ck.expires_at<=clock_timestamp() or e.accepted_quote is distinct from ck.quote_id or
    not ((ck.phase='deposit' and p.state='provisional' and p.deadline>clock_timestamp()) or
      (ck.phase='balance' and p.state='confirmed' and q.ends_at+interval '7 days'>clock_timestamp())) or
    e.status in ('cancelled','declined') or (q.merchant_account_id is not null and exists(
      select from group_pay.checkout_lines l join group_ops.guests g on g.id=l.guest_id
      where l.checkout_id=wanted and not g.requested
    )) then
    insert into group_pay.charges(id,checkout_id,intent_id,cents,disposition) values(charge,wanted,intent,gross,'refund_due');
    update group_pay.checkouts set state='refund_due' where id=wanted;
    return 'refund_due';
  end if;
  if exists(select from group_pay.checkout_lines l where l.checkout_id=wanted and
    not exists(select from group_pay.obligations o where o.quote_id=ck.quote_id
      and o.guest_id is not distinct from l.guest_id and o.phase=l.phase
      and l.cents<=greatest(o.cents-group_pay.paid(ck.event_id,l.guest_id,l.phase),0)
      and l.booking_fee_cents<=greatest(o.booking_fee_cents-group_pay.fee_paid(ck.event_id,l.guest_id),0))) then
    insert into group_pay.charges(id,checkout_id,intent_id,cents,disposition) values(charge,wanted,intent,gross,'refund_due');
    update group_pay.checkouts set state='refund_due' where id=wanted;
    return 'refund_due';
  end if;
  insert into group_pay.charges(id,checkout_id,intent_id,cents,disposition) values(charge,wanted,intent,gross,'accepted');
  insert into group_pay.allocations(charge_id,event_id,guest_id,phase,payer_id,cents,booking_fee_cents)
    select charge,ck.event_id,guest_id,phase,ck.payer_id,cents,booking_fee_cents from group_pay.checkout_lines where checkout_id=wanted;
  update group_pay.checkouts set state='captured' where id=wanted;
  perform group_pay.refresh(ck.event_id);
  return 'accepted';
end $$;

create or replace function group_pay.read(wanted uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans; q group_ops.quotes;
  role_name text; own_guest uuid;
begin
  select * into e from group_ops.events where id=wanted;
  role_name:=group_ops.role_for(e,actor);
  if role_name is null then return null; end if;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  select * into q from group_ops.quotes where id=e.accepted_quote;
  if role_name='guest' then select id into own_guest from group_ops.guests where event_id=wanted and guest_user=actor; end if;
  return jsonb_build_object('mode',p.mode,'state',p.state,'deadline',p.deadline,
    'recoveryUntil',q.ends_at+interval '7 days',
    'externalAllowed',q.acquisition_source='direct' and not exists(select from group_pay.marketplace_evidence m
      where m.event_id=wanted and m.qualified and not m.disputed),
    'policy', (select jsonb_build_object('version',pol.policy_version,'fullRefundBefore',pol.full_refund_before)
      from group_pay.policies pol where pol.quote_id=e.accepted_quote),
    'direct',q.merchant_account_id is not null,'quoteId',q.id,
    'fee',case when role_name='guest' then null else q.protection_cents end,
    'feePaid',case when role_name='guest' then null when q.merchant_account_id is null then group_pay.paid(wanted,null,'protection')
      else (select coalesce(sum(group_pay.fee_paid(wanted,o.guest_id)),0) from group_pay.obligations o
        where o.quote_id=p.quote_id and o.phase='deposit') end,
    'cases',coalesce((select jsonb_agg(jsonb_build_object('guest',c.guest_id,'outcome',c.outcome,'status',c.status,
      'deposit',c.deposit_cents,'fee',case when role_name='guest' then null else c.fee_cents end) order by c.created_at)
      from group_pay.cancellation_cases c where c.event_id=wanted and (role_name<>'guest' or c.guest_id=own_guest)),'[]'::jsonb),
    'guests',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,
      'deposit',o.cents,'depositPaid',group_pay.paid(wanted,g.id,'deposit'),
      'bookingFee',o.booking_fee_cents,'bookingFeePaid',group_pay.fee_paid(wanted,g.id),
      'accepted',exists(select from group_pay.quote_consents consent where consent.quote_id=q.id and consent.guest_id=g.id),
      'mayAttest',role_name='organizer' and g.guest_user is null and g.requested and not exists(
        select from group_ops.guest_links l where l.guest_id=g.id and l.revoked_at is null and l.expires_at>clock_timestamp()),
      'authority',(select r.authority from group_pay.representatives r where r.event_id=wanted and r.guest_id=g.id and r.actor_id=actor),
      'mayAccept',g.requested and (g.guest_user=actor or (g.guest_user is null and exists(
        select from group_pay.representatives r where r.event_id=wanted and r.guest_id=g.id and r.actor_id=actor))),
      'balance',(select cents from group_pay.obligations where quote_id=p.quote_id and guest_id=g.id and phase='balance'),
      'balancePaid',group_pay.paid(wanted,g.id,'balance'),
      'externalPaid',coalesce((select sum(x.cents) from group_pay.external_balances x
        where x.event_id=wanted and x.guest_id=g.id and x.status='confirmed'),0),
      'externalStatus',(select x.status from group_pay.external_balances x where x.event_id=wanted
        and x.guest_id=g.id and x.quote_id=p.quote_id),
      'dueAt',(select c.completed_at from group_pay.completions c where c.event_id=wanted and c.guest_id=g.id),
      'completed',exists(select from group_pay.completions where event_id=wanted and guest_id=g.id),
      'covered',exists(select from group_pay.coverage where event_id=wanted and guest_id=g.id and revoked_at is null)) order by i.position)
      from group_ops.quote_items i join group_ops.guests g on g.id=i.guest_id
      join group_pay.obligations o on o.quote_id=i.quote_id and o.guest_id=i.guest_id and o.phase='deposit'
      where i.quote_id=p.quote_id and (role_name<>'guest' or g.id=own_guest)),'[]'::jsonb));
end $$;

create or replace function group_pay.cover(wanted uuid, place uuid, enabled boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e group_ops.events; p group_pay.plans; actor uuid:=booking_engine.actor();
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  if e.organizer_id is distinct from actor or p.mode<>'guests' or p.state<>'provisional' or p.deadline<=clock_timestamp() or
    not exists(select from group_pay.obligations where quote_id=p.quote_id and guest_id=place and phase='deposit') then
    raise exception 'Unpaid place unavailable.' using errcode='42501';
  end if;
  if exists(select from group_ops.quotes where id=p.quote_id and merchant_account_id is not null) then
    raise exception 'Use the group sponsorship agreement.' using errcode='42501';
  end if;
  if enabled then
    insert into group_pay.coverage(event_id,guest_id,authorized_by,revoked_at) values(wanted,place,actor,null)
      on conflict(event_id,guest_id) do update set authorized_at=clock_timestamp(),revoked_at=null;
  else
    update group_pay.coverage set revoked_at=clock_timestamp() where event_id=wanted and guest_id=place;
  end if;
  return jsonb_build_object('covered',enabled);
end $$;
