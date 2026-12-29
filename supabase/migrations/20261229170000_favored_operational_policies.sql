-- Pass 2 is prospective. Sandbox regression fixtures and preexisting agreements
-- retain their previous behavior until a studio enters the controlled V1 pilot.
create table favored_legal.operating_entities (
  id uuid primary key default gen_random_uuid(),
  registered_name text not null,
  legal_form text not null,
  trading_name text not null check (trading_name='Favored'),
  jurisdiction text not null,
  business_address text not null,
  registration text not null,
  legal_email text not null,
  privacy_email text not null,
  support_email text not null,
  payment_account_reference text not null,
  effective_at timestamptz not null unique,
  recorded_at timestamptz not null default clock_timestamp(),
  recorded_by uuid not null,
  check (effective_at>=recorded_at)
);
alter table favored_legal.operating_entities enable row level security;
alter table favored_legal.documents add column operating_entity_id uuid references favored_legal.operating_entities;
alter table favored_legal.acceptances add column operating_entity_id uuid references favored_legal.operating_entities;

create function favored_legal.link_document_entity() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.effective_at is not null and old.effective_at<=clock_timestamp() and new is distinct from old then
    raise exception 'Effective agreements are immutable.' using errcode='55000';
  end if;
  if new.effective_at is distinct from old.effective_at and new.effective_at is not null then
    perform pg_advisory_xact_lock(hashtext('favored operating entity'));
    select e.id into new.operating_entity_id from favored_legal.operating_entities e
    where e.effective_at<=new.effective_at order by e.effective_at desc limit 1;
    if new.operating_entity_id is null then
      raise exception 'Record a complete operating entity before scheduling publication.' using errcode='22023';
    end if;
  end if;
  return new;
end $$;
create trigger favored_operating_entity_publication before update on favored_legal.documents
for each row execute function favored_legal.link_document_entity();

create function favored_legal.link_acceptance_entity() returns trigger
language plpgsql set search_path='' as $$
begin
  select d.operating_entity_id into new.operating_entity_id from favored_legal.documents d where d.id=new.document_id;
  return new;
end $$;
create trigger favored_acceptance_entity before insert on favored_legal.acceptances
for each row execute function favored_legal.link_acceptance_entity();

create table favored_legal.retention_categories (
  category text primary key,
  days integer not null check(days between 1 and 3653)
);
alter table favored_legal.retention_categories enable row level security;
insert into favored_legal.retention_categories values
  ('financial_tax',2557),('agreements_bookings',2557),('resolved_disputes',1096),
  ('reference_photos',90),('arrival_verification',90),('routine_reliability',90),
  ('routine_security',90),('account_recovery',30),('backup_target',30);

create table favored_legal.holds (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid references public.booking_requests,
  event_id uuid references group_ops.events,
  reason text not null,
  placed_by uuid not null,
  placed_at timestamptz not null default clock_timestamp(),
  released_by uuid,
  released_at timestamptz,
  check (num_nonnulls(booking_id,event_id)=1)
);
alter table favored_legal.holds enable row level security;
create index favored_active_booking_holds on favored_legal.holds(booking_id) where released_at is null;
create index favored_active_group_holds on favored_legal.holds(event_id) where released_at is null;

create table favored_legal.deletion_requests (
  account_id uuid primary key,
  requested_at timestamptz not null default clock_timestamp(),
  status text not null default 'open' check(status in ('open','review','resolved')),
  decision text
);
alter table favored_legal.deletion_requests enable row level security;

create table favored_legal.tax_treatments (
  region text not null check(region in ('IA','MN')),
  service_key text not null,
  service_treatment text not null check(service_treatment in ('unresolved','taxable','exempt')),
  fee_treatment text not null check(fee_treatment in ('unresolved','taxable','exempt')),
  determination text not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(region,service_key)
);
alter table favored_legal.tax_treatments enable row level security;

create table booking_engine.v1_pilot_studios (
  business_id uuid primary key references public.businesses,
  entered_at timestamptz not null default clock_timestamp(),
  entered_by uuid not null
);
alter table booking_engine.v1_pilot_studios enable row level security;
revoke all on booking_engine.v1_pilot_studios from public,anon,authenticated,service_role;

create table booking_engine.v1_service_reviews (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services on delete cascade,
  business_id uuid not null references public.businesses,
  region text not null check(region in ('IA','MN')),
  status text not null check(status in ('license_verified','registration_verified','exemption_documented','pending','restricted','ineligible')),
  source_url text not null check(source_url ~ '^https://'),
  scope text not null check(length(btrim(scope)) between 3 and 1500),
  evidence_reference text not null check(length(btrim(evidence_reference)) between 3 and 500),
  reason text not null check(length(btrim(reason)) between 3 and 1500),
  expires_at timestamptz,
  service_snapshot jsonb not null,
  reviewed_by uuid not null,
  reviewed_at timestamptz not null default clock_timestamp()
);
alter table booking_engine.v1_service_reviews enable row level security;
revoke all on booking_engine.v1_service_reviews from public,anon,authenticated,service_role;
create index v1_service_review_latest on booking_engine.v1_service_reviews(service_id,reviewed_at desc,id desc);

create function booking_engine.v1_service_scope(service public.services, studio public.businesses) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_array(service.name,service.description,studio.region,studio.city,studio.work_location_type,studio.public_salon_address,
    (select coalesce(jsonb_agg(jsonb_build_array(a.id,a.name) order by a.id),'[]')
      from public.service_add_ons a where a.business_id=studio.id and (service.menu_details->'addonIds') ? a.id::text));
$$;

create function booking_engine.v1_pilot(studio uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select from booking_engine.v1_pilot_studios where business_id=studio);
$$;

create function booking_engine.v1_service_available(studio uuid, service uuid, starts timestamptz default null) returns boolean
language sql stable set search_path='' as $$
  select not booking_engine.v1_pilot(studio) or exists(
    select from public.services s join public.businesses b on b.id=s.business_id
    join lateral (select * from booking_engine.v1_service_reviews where service_id=s.id order by reviewed_at desc,id desc limit 1) v on true
    where s.id=service and s.business_id=studio and s.active and b.region=v.region
      and v.service_snapshot=booking_engine.v1_service_scope(s,b)
      and v.status in ('license_verified','registration_verified','exemption_documented')
      and (v.expires_at is null or v.expires_at>greatest(statement_timestamp(),starts))
      and exists(select from trust_ops.verifications i where i.business_id=b.id and i.kind='identity'
        and i.status='verified' and (i.expires_at is null or i.expires_at>greatest(statement_timestamp(),starts)))
  );
$$;

create function booking_engine.assert_v1_service(studio uuid, service uuid, starts timestamptz default null)
returns void language plpgsql set search_path='' as $$
begin
  if not booking_engine.v1_service_available(studio,service,starts) then
    raise exception 'This service or venue requires current pilot verification.' using errcode='42501';
  end if;
end $$;

create function booking_engine.v1_service_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare studio uuid; service uuid; starts timestamptz;
begin
  case tg_table_name
    when 'booking_requests' then
      studio:=new.business_id; service:=new.service_id; starts:=new.requested_start;
    when 'booking_quotes' then
      select business_id,service_id into studio,service from public.booking_requests where id=new.request_id;
      starts:=new.starts_at;
    when 'bookings' then
      if tg_op='UPDATE' and new.active_quote_id is not distinct from old.active_quote_id then return new; end if;
      select business_id,service_id into studio,service from public.booking_requests where id=new.id;
      starts:=new.starts_at;
    when 'manual_appointments' then
      if tg_op='UPDATE' and new.status<>'scheduled' then return new; end if;
      studio:=new.business_id; service:=new.service_id; starts:=new.starts_at;
    when 'quote_items' then
      select e.business_id,g.service_id into studio,service from group_ops.events e
        join group_ops.guests g on g.event_id=e.id where e.id=new.event_id and g.id=new.guest_id;
      starts:=new.starts_at;
    when 'checkout_lines' then
      if new.guest_id is null then return new; end if;
      select e.business_id,g.service_id,i.starts_at into studio,service,starts from group_pay.checkouts ck
        join group_ops.events e on e.id=ck.event_id join group_ops.guests g on g.event_id=e.id
        join group_ops.quote_items i on i.quote_id=ck.quote_id and i.guest_id=g.id
        where ck.id=new.checkout_id and g.id=new.guest_id;
      if new.phase<>'deposit' then return new; end if;
    when 'checkouts' then
      if new.phase<>'deposit' then return new; end if;
      select r.business_id,r.service_id,q.starts_at into studio,service,starts
      from stripe_sandbox.snapshots s join public.booking_requests r on r.id=s.booking_id
      join public.booking_quotes q on q.id=s.quote_id where s.id=new.snapshot_id;
  end case;
  perform booking_engine.assert_v1_service(studio,service,starts);
  return new;
end $$;
create trigger favored_v1_service_request before insert on public.booking_requests for each row execute function booking_engine.v1_service_guard();
create trigger favored_v1_service_quote before insert on public.booking_quotes for each row execute function booking_engine.v1_service_guard();
create trigger favored_v1_service_accept before insert or update of active_quote_id on public.bookings for each row execute function booking_engine.v1_service_guard();
create trigger favored_v1_service_manual before insert or update of service_id,starts_at on public.manual_appointments for each row execute function booking_engine.v1_service_guard();
create trigger favored_v1_service_group before insert on group_ops.quote_items for each row execute function booking_engine.v1_service_guard();
create trigger favored_v1_service_group_deposit before insert on group_pay.checkout_lines for each row execute function booking_engine.v1_service_guard();
create trigger favored_v1_service_deposit before insert on stripe_sandbox.checkouts for each row execute function booking_engine.v1_service_guard();

-- Keep unavailable services out of the public booking menu and prevent direct slot lookup.
create or replace function public.booking_menu(wanted_slug text, private_link boolean)
returns table (name text, professional_name text, city text, region text, timezone text, is_demo boolean,
  service_id uuid, service_name text, description text, duration_minutes integer, buffer_minutes integer,
  labor_cents integer, materials_cents integer, currency text)
language sql stable security definer set search_path='' as $$
  select m.* from booking_engine.menu(wanted_slug,private_link) m
  join public.services s on s.id=m.service_id where booking_engine.v1_service_available(s.business_id,s.id);
$$;

create or replace function public.booking_slots(wanted_slug text, wanted_service uuid, local_day date, private_link boolean)
returns table (starts_at timestamptz) language sql stable security definer set search_path='' as $$
  select slot.starts_at from booking_engine.public_slots(wanted_slug,wanted_service,local_day,private_link) slot
  join public.services s on s.id=wanted_service where booking_engine.v1_service_available(s.business_id,s.id,slot.starts_at);
$$;

create function public.favored_v1_governance(command text, payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); legal boolean:=trust_ops.has_role(actor,'legal_owner');
  verification boolean:=trust_ops.has_role(actor,'verification'); target uuid; s public.services; b public.businesses;
  key text; value text; effective timestamptz; decision text;
begin
  if not legal and not verification then raise exception 'Governance access required.' using errcode='42501'; end if;
  if command='read' then
    return jsonb_build_object(
      'legal',legal,'verification',verification,
      'entities',case when legal then (select coalesce(jsonb_agg(e order by effective_at desc),'[]') from favored_legal.operating_entities e) else '[]'::jsonb end,
      'retention',case when legal then (select jsonb_object_agg(category,days) from favored_legal.retention_categories) else '{}'::jsonb end,
      'deletions',case when legal then (select coalesce(jsonb_agg(d),'[]') from (select * from favored_legal.deletion_requests order by requested_at desc limit 50) d) else '[]'::jsonb end,
      'holds',case when legal then (select coalesce(jsonb_agg(h),'[]') from (select * from favored_legal.holds where released_at is null order by placed_at desc limit 50) h) else '[]'::jsonb end,
      'services',(select coalesce(jsonb_agg(v),'[]') from (
        select distinct on (r.service_id) r.*,svc.name
        from booking_engine.v1_service_reviews r join public.services svc on svc.id=r.service_id
        order by r.service_id,r.reviewed_at desc,r.id desc limit 50) v));
  end if;

  if command='service-review' and verification then
    select * into s from public.services where id=(payload->>'service')::uuid;
    select * into b from public.businesses where id=s.business_id for update;
    if b.owner_id=actor then raise exception 'An independent reviewer must verify this service.' using errcode='42501'; end if;
    if b.region is null or b.region not in ('IA','MN') then raise exception 'Choose a service in the pilot geography.' using errcode='22023'; end if;
    decision:=payload->>'status';
    if decision in ('license_verified','registration_verified')
      and ((payload->>'expires')::timestamptz is null or (payload->>'expires')::timestamptz<=clock_timestamp()) then
      raise exception 'Set a future credential recheck or expiration date.' using errcode='22023';
    end if;
    insert into booking_engine.v1_pilot_studios(business_id,entered_by) values(b.id,actor) on conflict do nothing;
    insert into booking_engine.v1_service_reviews(service_id,business_id,region,status,source_url,scope,evidence_reference,reason,expires_at,service_snapshot,reviewed_by)
      values(s.id,b.id,b.region,decision,payload->>'source',payload->>'scope',payload->>'evidence',payload->>'reason',
        (payload->>'expires')::timestamptz,booking_engine.v1_service_scope(s,b),actor) returning id into target;
  elsif not legal then
    raise exception 'Legal owner required.' using errcode='42501';
  elsif command='entity' then
    foreach key in array array['registered_name','legal_form','jurisdiction','business_address','registration','legal_email','privacy_email','support_email','payment_account_reference'] loop
      value:=btrim(payload->>key);
      if value is null or length(value) not between 2 and 500 or value ~* '(\[|placeholder|^pending$|^unknown$|^n/a$|^tbd$)' then
        raise exception 'Resolve every operating entity field.' using errcode='22023';
      end if;
      if key like '%email' and value !~ '^[^ @]+@[^ @]+\.[^ @]+$' then
        raise exception 'Supply approved contact email addresses.' using errcode='22023';
      end if;
    end loop;
    effective:=(payload->>'effective')::timestamptz;
    perform pg_advisory_xact_lock(hashtext('favored operating entity'));
    if effective is null or effective<=clock_timestamp() or
      exists(select from favored_legal.operating_entities e where e.effective_at>=effective)
      or exists(select from favored_legal.documents d where d.effective_at>=effective) then
      raise exception 'Schedule the transition after existing entity and legal publications.' using errcode='22023';
    end if;
    insert into favored_legal.operating_entities(registered_name,legal_form,trading_name,jurisdiction,business_address,
      registration,legal_email,privacy_email,support_email,payment_account_reference,effective_at,recorded_by)
    values(btrim(payload->>'registered_name'),btrim(payload->>'legal_form'),'Favored',btrim(payload->>'jurisdiction'),
      btrim(payload->>'business_address'),btrim(payload->>'registration'),btrim(payload->>'legal_email'),
      btrim(payload->>'privacy_email'),btrim(payload->>'support_email'),btrim(payload->>'payment_account_reference'),effective,actor)
    returning id into target;
  elsif command='retention' then
    update favored_legal.retention_categories set days=(payload->>'days')::integer where category=payload->>'category';
    if not found then raise exception 'Unknown retention category.' using errcode='22023'; end if;
  elsif command='hold' then
    if length(btrim(coalesce(payload->>'reason',''))) not between 3 and 1500 then raise exception 'Add a case reason.' using errcode='22023'; end if;
    insert into favored_legal.holds(booking_id,event_id,reason,placed_by)
      values(nullif(payload->>'booking','')::uuid,nullif(payload->>'group_id','')::uuid,btrim(payload->>'reason'),actor) returning id into target;
  elsif command='release-hold' then
    if length(btrim(coalesce(payload->>'reason',''))) not between 3 and 1500 then raise exception 'Add a release reason.' using errcode='22023'; end if;
    update favored_legal.holds set released_by=actor,released_at=clock_timestamp()
      where id=(payload->>'id')::uuid and released_at is null returning id into target;
    if not found then raise exception 'Hold unavailable.' using errcode='22023'; end if;
  elsif command='tax' then
    if length(btrim(coalesce(payload->>'determination',''))) not between 3 and 1500 then raise exception 'Record basis and sourcing.' using errcode='22023'; end if;
    insert into favored_legal.tax_treatments values(payload->>'region',payload->>'service_key',payload->>'service_treatment',
      payload->>'fee_treatment',payload->>'determination',actor,clock_timestamp())
    on conflict(region,service_key) do update set service_treatment=excluded.service_treatment,fee_treatment=excluded.fee_treatment,
      determination=excluded.determination,recorded_by=actor,recorded_at=clock_timestamp();
  else
    raise exception 'Unknown governance command.' using errcode='22023';
  end if;
  insert into trust_ops.audit(actor_id,action,subject,reason)
    values(actor,'legal.v1.'||command,coalesce(target::text,payload->>'category',payload->>'service_key','configuration'),
      case when command='retention' then payload->>'days' else left(coalesce(payload->>'reason',''),1500) end);
  return jsonb_build_object('id',target);
end $$;
revoke all on function public.favored_v1_governance(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_governance(text,jsonb) to authenticated;

create function public.favored_request_account_deletion() returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  insert into favored_legal.deletion_requests(account_id) values(actor) on conflict(account_id) do nothing;
  if found then
    insert into trust_ops.audit(actor_id,action,subject) values(actor,'legal.v1.deletion_requested',actor::text);
  end if;
end $$;
revoke all on function public.favored_request_account_deletion() from public,anon,authenticated,service_role;
grant execute on function public.favored_request_account_deletion() to authenticated;

create or replace function platform_ops.purge_expired_group_references(batch_size integer default 100, dry_run boolean default true)
returns integer language plpgsql security definer set search_path='' as $$
declare found_count integer;
begin
  if batch_size is null or batch_size not between 1 and 100 or dry_run is null then
    raise exception 'Use a batch of 1 to 100 reference images.' using errcode='22023';
  end if;
  with candidates as (
    select image.id from group_ops.reference_images image join group_ops.events e on e.id=image.event_id
    where image.expires_at<=clock_timestamp() and e.status in ('cancelled','completed')
      and not exists(select from group_pay.checkouts k where k.event_id=e.id)
      and not exists(select from platform_ops.finance_reviews review where review.event_id=e.id)
      and not exists(select from favored_legal.holds h where h.event_id=e.id and h.released_at is null)
      and (not booking_engine.v1_pilot(e.business_id) or e.completed_at is null or e.completed_at + make_interval(days=>(
        select days from favored_legal.retention_categories where category='reference_photos'))<=clock_timestamp())
    order by image.expires_at,image.id limit batch_size for update of e,image skip locked
  ), removed as (
    delete from group_ops.reference_images image using candidates c where image.id=c.id and not dry_run returning image.id
  )
  select case when dry_run then (select count(*) from candidates) else (select count(*) from removed) end into found_count;
  return found_count;
end $$;

-- These functions never submit a payment. They freeze the decision inputs that
-- finance will use against actual captured amounts and original charge context.
create function booking_engine.v1_deadline(starts timestamptz, confirmed timestamptz, hours integer) returns timestamptz
language sql immutable strict set search_path='' as $$
  select case when confirmed > starts-make_interval(hours=>hours)
    then least(starts,confirmed+interval '30 minutes') else starts-make_interval(hours=>hours) end;
$$;
create function booking_engine.v1_forfeiture(disclosed integer, paid integer, principal integer) returns integer
language sql immutable strict set search_path='' as $$
  select greatest(0,least(disclosed,paid,principal/2));
$$;
create function booking_engine.v1_late_fee(disclosed integer, principal integer) returns integer
language sql immutable strict set search_path='' as $$
  select greatest(0,least(disclosed,principal/10,2500));
$$;

create table booking_engine.v1_terms (
  quote_id uuid primary key references public.booking_quotes,
  booking_id uuid not null references public.booking_requests,
  accepted_at timestamptz not null,
  starts_at timestamptz not null,
  cancellation_hours integer not null check(cancellation_hours in (12,24,48,72,168)),
  deadline timestamptz not null,
  arrival_minutes integer not null,
  principal_cents integer not null,
  disclosed_forfeiture_cents integer not null,
  late_fee_cents integer not null,
  policy jsonb not null
);
alter table booking_engine.v1_terms enable row level security;
revoke all on booking_engine.v1_terms from public,anon,authenticated,service_role;

create or replace function favored_legal.check_stylist_publication() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.terms ? 'reschedule_fee_cents'
    or (new.terms ? 'cancellation_hours' and (new.terms->>'cancellation_hours')::integer not in (12,24,48,72,168))
    or (new.terms ? 'late_fee_cents' and (new.terms->>'late_fee_cents')::integer>2500)
    or coalesce(new.terms->>'refund_conditions','') ~* '(non.?refundable|no refunds|all deposits (are )?final)' then
    raise exception 'This policy conflicts with mandatory Favored protections.' using errcode='22023';
  end if;
  return new;
end $$;

create function booking_engine.freeze_v1_terms() returns trigger
language plpgsql security definer set search_path='' as $$
declare r public.booking_requests; q public.booking_quotes; terms jsonb; notice integer; accepted timestamptz:=clock_timestamp();
begin
  if tg_op='UPDATE' and new.active_quote_id is not distinct from old.active_quote_id then return new; end if;
  select * into r from public.booking_requests where id=new.id;
  if not booking_engine.v1_pilot(r.business_id) then return new; end if;
  select * into q from public.booking_quotes where id=new.active_quote_id;
  select policy into terms from booking_engine.quote_guidance where quote_id=q.id;
  notice:=coalesce((terms->>'cancellation_hours')::integer,48);
  if notice not in (12,24,48,72,168)
    or q.cancellation_terms ~* '(non.?refundable|no refunds|all deposits (are )?final)'
    or coalesce(terms->>'refund_conditions','') ~* '(non.?refundable|no refunds|all deposits (are )?final)'
    or terms ? 'reschedule_fee_cents' then
    raise exception 'The existing stylist policy needs review before accepting new appointments.' using errcode='22023';
  end if;
  if coalesce((terms->>'late_fee_cents')::integer,0)>booking_engine.v1_late_fee(2500,q.labor_cents+q.materials_cents) then
    raise exception 'The disclosed late fee exceeds the allowed amount for this quote.' using errcode='22023';
  end if;
  insert into booking_engine.v1_terms values(q.id,new.id,accepted,new.starts_at,notice,
    booking_engine.v1_deadline(new.starts_at,accepted,notice),coalesce((terms->>'late_minutes')::integer,0),
    q.labor_cents+q.materials_cents,coalesce((terms->>'deposit_forfeiture_cents')::integer,0),
    coalesce((terms->>'late_fee_cents')::integer,0),coalesce(terms,'{}'));
  return new;
end $$;
create trigger favored_v1_freeze_terms after insert or update of active_quote_id on public.bookings
for each row execute function booking_engine.freeze_v1_terms();

create table booking_engine.v1_cancellations (
  booking_id uuid primary key references public.booking_requests,
  quote_id uuid not null references booking_engine.v1_terms,
  event_id uuid not null unique references public.booking_events,
  actor_id uuid not null,
  submitted_at timestamptz not null,
  reason text not null check(reason in ('timely_customer','late_customer','professional','confirmed_no_show'))
);
alter table booking_engine.v1_cancellations enable row level security;
revoke all on booking_engine.v1_cancellations from public,anon,authenticated,service_role;

create table stripe_sandbox.v1_refund_obligations (
  booking_id uuid not null references booking_engine.v1_cancellations,
  charge_id text not null references stripe_sandbox.charges,
  payer_id uuid not null,
  merchant_account_id text not null,
  principal_paid integer not null,
  fee_paid integer not null,
  forfeited integer not null,
  principal_refund integer not null,
  fee_refund integer not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key(booking_id,charge_id),
  check(principal_paid>=forfeited+principal_refund),
  check(fee_paid>=fee_refund)
);
alter table stripe_sandbox.v1_refund_obligations enable row level security;
revoke all on stripe_sandbox.v1_refund_obligations from public,anon,authenticated,service_role;

create function booking_engine.v1_record_cancellation() returns trigger
language plpgsql security definer set search_path='' as $$
declare terms booking_engine.v1_terms; decision text; payment record; retained integer; actor_is_customer boolean; opened uuid; refund_due integer;
begin
  if new.kind not in ('cancelled','no_show') then return new; end if;
  select t.* into terms from public.bookings b join booking_engine.v1_terms t on t.quote_id=b.active_quote_id
    where b.id=new.request_id;
  if terms.quote_id is null then return new; end if;
  select customer_id=new.actor_id into actor_is_customer from public.booking_requests where id=new.request_id;
  decision:=case when new.kind='no_show' then 'confirmed_no_show'
    when not actor_is_customer then 'professional' when statement_timestamp()<=terms.deadline then 'timely_customer' else 'late_customer' end;
  insert into booking_engine.v1_cancellations values(new.request_id,terms.quote_id,new.id,new.actor_id,statement_timestamp(),decision)
    on conflict do nothing;
  if not found then return new; end if;
  for payment in
    select c.id,s.customer_id as payer,r.merchant_account_id,
      greatest(0,c.gross-least(c.gross,s.protection)) as paid,least(c.gross,s.protection) as fee
    from stripe_sandbox.charges c join stripe_sandbox.checkouts k on k.id=c.checkout_id
    join stripe_sandbox.snapshots s on s.id=k.snapshot_id
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where c.booking_id=new.request_id and k.phase='deposit' and c.disposition='accepted' and r.architecture='direct_v1'
    order by c.id for update of c
  loop
    retained:=case when decision in ('late_customer','confirmed_no_show')
      then booking_engine.v1_forfeiture(terms.disclosed_forfeiture_cents,payment.paid,terms.principal_cents) else 0 end;
    insert into stripe_sandbox.v1_refund_obligations(booking_id,charge_id,payer_id,merchant_account_id,principal_paid,fee_paid,forfeited,principal_refund,fee_refund)
      values(new.request_id,payment.id,payment.payer,payment.merchant_account_id,payment.paid,payment.fee,retained,
        payment.paid-retained,case when decision in ('professional','timely_customer') then payment.fee else 0 end);
  end loop;
  select coalesce(sum(principal_refund+fee_refund),0) into refund_due from stripe_sandbox.v1_refund_obligations
    where booking_id=new.request_id;
  if refund_due>0 then
    insert into trust_ops.cases(id,booking_id,business_id,opened_by,kind)
      select gen_random_uuid(),r.id,r.business_id,new.actor_id,'refund' from public.booking_requests r where r.id=new.request_id
      on conflict do nothing returning id into opened;
    if opened is not null then
      insert into trust_ops.case_events(id,case_id,actor_id,actor_role,kind,body) values
        (gen_random_uuid(),opened,new.actor_id,'reporter','opened',
         'Review the V1 cancellation obligation of '||refund_due||' cents against the original merchant capture.');
    end if;
  end if;
  return new;
end $$;
create trigger favored_v1_cancellation after insert on public.booking_events for each row execute function booking_engine.v1_record_cancellation();

create table booking_engine.v1_no_shows (
  booking_id uuid primary key references public.booking_requests,
  quote_id uuid not null references booking_engine.v1_terms,
  customer_id uuid not null,
  stylist_id uuid not null,
  report text not null,
  reported_at timestamptz not null,
  challenge_until timestamptz not null,
  challenge text,
  state text not null default 'reported' check(state in ('reported','disputed','confirmed','dismissed')),
  decided_at timestamptz,
  decided_by uuid,
  decision text
);
alter table booking_engine.v1_no_shows enable row level security;
revoke all on booking_engine.v1_no_shows from public,anon,authenticated,service_role;
create index v1_no_show_customer on booking_engine.v1_no_shows(customer_id,decided_at desc) where state='confirmed';

create table booking_engine.v1_request_only (
  account_id uuid primary key,
  since timestamptz not null
);
alter table booking_engine.v1_request_only enable row level security;
revoke all on booking_engine.v1_request_only from public,anon,authenticated,service_role;

create table booking_engine.v1_customer_blocks (
  business_id uuid not null references public.businesses,
  customer_id uuid not null,
  blocked_by uuid not null,
  blocked_at timestamptz not null default clock_timestamp(),
  primary key(business_id,customer_id)
);
alter table booking_engine.v1_customer_blocks enable row level security;
revoke all on booking_engine.v1_customer_blocks from public,anon,authenticated,service_role;

create function booking_engine.v1_request_restrictions() returns trigger
language plpgsql security definer set search_path='' as $$
declare since_when timestamptz;
begin
  if exists(select from booking_engine.v1_customer_blocks b where b.business_id=new.business_id and b.customer_id=new.customer_id) then
    raise exception 'This professional cannot take new bookings from this account.' using errcode='42501';
  end if;
  if new.instant_checkout then
    select since into since_when from booking_engine.v1_request_only where account_id=new.customer_id for update;
    if since_when is not null then
      if since_when+interval '30 days'>clock_timestamp() or exists(
          select from booking_engine.v1_no_shows n where n.customer_id=new.customer_id and n.state='disputed')
        or 3>(select count(*) from public.booking_events e join public.booking_requests r on r.id=e.request_id
          where r.customer_id=new.customer_id and e.kind='completed' and e.created_at>greatest(since_when,
            coalesce((select max(n.decided_at) from booking_engine.v1_no_shows n where n.customer_id=new.customer_id and n.state='confirmed'),since_when))
            and not trust_ops.financial_hold(r.id)) then
        raise exception 'Your account can request appointments for professional approval.' using errcode='42501';
      end if;
      delete from booking_engine.v1_request_only where account_id=new.customer_id;
      insert into trust_ops.audit(actor_id,action,subject) values(new.customer_id,'v1.reliability.restored',new.customer_id::text);
    end if;
  end if;
  return new;
end $$;
create trigger favored_v1_customer_restrictions before insert on public.booking_requests
for each row execute function booking_engine.v1_request_restrictions();

create function booking_engine.v1_guard_no_show() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='no_show' and new.status is distinct from old.status and exists(
      select from public.bookings b join booking_engine.v1_terms t on t.quote_id=b.active_quote_id where b.id=new.id)
    and not exists(select from booking_engine.v1_no_shows where booking_id=new.id and state='confirmed') then
    raise exception 'Report and review this no-show before it can be confirmed.' using errcode='42501';
  end if;
  return new;
end $$;
create trigger favored_v1_no_show_guard before update of status on public.booking_requests
for each row execute function booking_engine.v1_guard_no_show();

create table booking_engine.v1_arrivals (
  booking_id uuid primary key references public.booking_requests,
  account_id uuid not null,
  checked_in_at timestamptz not null default clock_timestamp()
);
alter table booking_engine.v1_arrivals enable row level security;
revoke all on booking_engine.v1_arrivals from public,anon,authenticated,service_role;

create table booking_engine.v1_late_assessments (
  booking_id uuid primary key references public.booking_requests,
  quote_id uuid not null references booking_engine.v1_terms,
  amount_cents integer not null check(amount_cents between 1 and 2500),
  assessed_at timestamptz not null default clock_timestamp(),
  state text not null default 'assessment' check(state in ('assessment','disputed','waived','reviewed')),
  challenge text,
  review text
);
alter table booking_engine.v1_late_assessments enable row level security;
revoke all on booking_engine.v1_late_assessments from public,anon,authenticated,service_role;

create table booking_engine.v1_delays (
  booking_id uuid primary key references public.booking_requests,
  reported_at timestamptz not null default clock_timestamp(),
  estimated_start timestamptz not null,
  reason text not null
);
alter table booking_engine.v1_delays enable row level security;
revoke all on booking_engine.v1_delays from public,anon,authenticated,service_role;

create function public.favored_v1_appointment(wanted uuid, command text, payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); r public.booking_requests; t booking_engine.v1_terms;
  incident booking_engine.v1_no_shows; booked public.bookings; professional uuid; reviewer boolean;
  note text:=btrim(coalesce(payload->>'note','')); now_at timestamptz:=clock_timestamp(); estimate timestamptz;
begin
  reviewer:=trust_ops.has_role(actor,'support') or trust_ops.has_role(actor,'legal_owner');
  if command='queue' and reviewer then
    return (select coalesce(jsonb_agg(i order by i.reported_at),'[]') from
      (select booking_id,reported_at,challenge_until,state from booking_engine.v1_no_shows
       where state in ('reported','disputed') order by reported_at limit 60) i);
  end if;
  select * into r from public.booking_requests where id=wanted for update;
  select owner_id into professional from public.businesses where id=r.business_id;
  if r.id is null or (actor<>r.customer_id and actor<>professional and not reviewer) then
    raise exception 'Appointment unavailable.' using errcode='42501';
  end if;
  select * into booked from public.bookings where id=wanted;
  select * into t from booking_engine.v1_terms where quote_id=booked.active_quote_id;
  if command='read' then
    if reviewer and actor<>r.customer_id and actor<>professional then
      insert into trust_ops.audit(actor_id,action,subject) values(actor,'v1.appointment_inspected',wanted::text);
    end if;
    return jsonb_build_object('terms',to_jsonb(t),'status',r.status,'stylist',actor=professional,'customer',actor=r.customer_id,'reviewer',reviewer,
      'incident',(select to_jsonb(n)-'customer_id'-'stylist_id' from booking_engine.v1_no_shows n where booking_id=wanted),
      'arrival',(select checked_in_at from booking_engine.v1_arrivals where booking_id=wanted),
      'late_fee',(select to_jsonb(l) from booking_engine.v1_late_assessments l where booking_id=wanted),
      'delay',(select to_jsonb(d) from booking_engine.v1_delays d where booking_id=wanted),
      'blocked',exists(select from booking_engine.v1_customer_blocks b where b.business_id=r.business_id and b.customer_id=r.customer_id),
      'reliability',case when actor=professional then jsonb_build_object(
        'completed',(select count(*) from public.booking_requests q where q.customer_id=r.customer_id and q.status='completed'),
        'no_shows',(select count(*) from booking_engine.v1_no_shows n where n.customer_id=r.customer_id
          and n.state='confirmed' and n.decided_at>=now_at-interval '90 days'),
        'approval_required',exists(select from booking_engine.v1_request_only where account_id=r.customer_id)) end,
      'cancellation',(select to_jsonb(c) from booking_engine.v1_cancellations c where booking_id=wanted),
      'refund_due',(select coalesce(sum(principal_refund+fee_refund),0) from stripe_sandbox.v1_refund_obligations where booking_id=wanted),
      'reconciled_refund',(select coalesce(sum(f.amount),0) from stripe_sandbox.refunds f join stripe_sandbox.v1_refund_obligations o
        on o.charge_id=f.charge_id where o.booking_id=wanted and f.status='succeeded'));
  end if;
  if length(note)>500 then raise exception 'Keep the reason to 500 characters.' using errcode='22023'; end if;
  if command in ('block','unblock') and actor=professional then
    if command='block' then
      insert into booking_engine.v1_customer_blocks(business_id,customer_id,blocked_by)
        values(r.business_id,r.customer_id,actor) on conflict do nothing;
    else
      delete from booking_engine.v1_customer_blocks where business_id=r.business_id and customer_id=r.customer_id;
    end if;
  elsif t.quote_id is null then
    raise exception 'This appointment uses earlier accepted terms.' using errcode='22023';
  elsif command='report-no-show' and actor=professional and note<>''
      and r.status='confirmed' and now_at>=t.starts_at+make_interval(mins=>t.arrival_minutes) then
    insert into booking_engine.v1_no_shows(booking_id,quote_id,customer_id,stylist_id,report,reported_at,challenge_until)
      values(wanted,t.quote_id,r.customer_id,professional,note,now_at,now_at+interval '48 hours') on conflict do nothing;
    perform platform_ops.enqueue_notification(r.customer_id,'email','modification','v1:no-show:'||wanted,
      jsonb_build_object('booking_id',wanted,'message','A no-show was reported. Open the appointment to review or challenge it.'));
  elsif command='challenge-no-show' and actor=r.customer_id and note<>'' then
    update booking_engine.v1_no_shows set state='disputed',challenge=note
      where booking_id=wanted and state='reported';
    if not found then raise exception 'Use support to review a decided report.' using errcode='22023'; end if;
  elsif command in ('confirm-no-show','dismiss-no-show') and reviewer and note<>'' and actor not in (professional,r.customer_id) then
    select * into incident from booking_engine.v1_no_shows where booking_id=wanted for update;
    if incident.state is null or incident.state not in ('reported','disputed') or
       (command='confirm-no-show' and (now_at<incident.challenge_until or r.status<>'confirmed' or incident.quote_id<>t.quote_id)) then
      raise exception 'Wait for the challenge window and review the current appointment.' using errcode='22023';
    end if;
    update booking_engine.v1_no_shows set state=case when command='confirm-no-show' then 'confirmed' else 'dismissed' end,
      decision=note,decided_at=now_at,decided_by=actor where booking_id=wanted;
    if command='confirm-no-show' then
      perform pg_advisory_xact_lock(hashtext('v1:no-show:'||r.customer_id));
      update public.booking_reservations set status='released' where request_id=wanted and status='held';
      update public.booking_requests set status='no_show',pending_quote_id=null where id=wanted;
      perform booking_engine.event(wanted,professional,t.quote_id,'no_show','confirmed','no_show',note);
      if 2<=(select count(*) from booking_engine.v1_no_shows where customer_id=r.customer_id
        and state='confirmed' and decided_at>=now_at-interval '90 days') then
        insert into booking_engine.v1_request_only values(r.customer_id,now_at) on conflict do nothing;
      end if;
    end if;
    perform platform_ops.enqueue_notification(r.customer_id,'email','modification','v1:no-show-decision:'||wanted,
      jsonb_build_object('booking_id',wanted,'message','The no-show review has a decision. Open your appointment to see it.'));
  elsif command='check-in' and actor=r.customer_id and r.status in ('confirmed','in_progress')
      and now_at between t.starts_at-interval '30 minutes' and booked.ends_at then
    insert into booking_engine.v1_arrivals(booking_id,account_id) values(wanted,actor) on conflict do nothing;
  elsif command='delay' and actor=professional and r.status in ('confirmed','in_progress') and note<>'' then
    estimate:=(payload->>'estimate')::timestamptz;
    if estimate is null or estimate<=now_at then raise exception 'Enter a future estimate.' using errcode='22023'; end if;
    insert into booking_engine.v1_delays(booking_id,estimated_start,reason) values(wanted,estimate,note)
      on conflict(booking_id) do update set estimated_start=excluded.estimated_start,reason=excluded.reason;
    update booking_engine.v1_late_assessments set state='waived' where booking_id=wanted;
    perform platform_ops.enqueue_notification(r.customer_id,'email','modification','v1:professional-delay:'||wanted,
      jsonb_build_object('booking_id',wanted,'message','Your stylist reported a delay. Open the appointment for their estimate.'));
  elsif command='assess-late' and actor=professional and r.status='completed' and t.late_fee_cents>0
      and not exists(select from booking_engine.v1_delays where booking_id=wanted)
      and exists(select from booking_engine.v1_arrivals where booking_id=wanted
        and checked_in_at>t.starts_at+make_interval(mins=>t.arrival_minutes)) then
    insert into booking_engine.v1_late_assessments(booking_id,quote_id,amount_cents)
      values(wanted,t.quote_id,booking_engine.v1_late_fee(t.late_fee_cents,t.principal_cents)) on conflict do nothing;
    perform platform_ops.enqueue_notification(r.customer_id,'email','modification','v1:late-assessment:'||wanted,
      jsonb_build_object('booking_id',wanted,'message','A late fee was assessed for review. No payment was collected.'));
  elsif command='waive-late' and actor=professional then
    update booking_engine.v1_late_assessments set state='waived' where booking_id=wanted;
  elsif command='challenge-late' and actor=r.customer_id and note<>'' then
    update booking_engine.v1_late_assessments set state='disputed',challenge=note where booking_id=wanted and state='assessment';
    if not found then raise exception 'Assessment unavailable.' using errcode='22023'; end if;
  elsif command in ('review-late','dismiss-late') and reviewer and actor not in (professional,r.customer_id) and note<>'' then
    update booking_engine.v1_late_assessments set state=case when command='review-late' then 'reviewed' else 'waived' end,
       review=note where booking_id=wanted and state in ('assessment','disputed');
    if not found then raise exception 'Assessment unavailable.' using errcode='22023'; end if;
  else
    raise exception 'This action is unavailable at this appointment stage.' using errcode='42501';
  end if;
  insert into trust_ops.audit(actor_id,action,subject) values(actor,'v1.'||command,wanted::text);
  return jsonb_build_object('saved',true);
end $$;
revoke all on function public.favored_v1_appointment(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_appointment(uuid,text,jsonb) to authenticated;

-- Keep the authenticated completion and payment indicators separate. The
-- existing completed state makes the remaining Stripe installment available.
create table booking_engine.v1_completion (
  booking_id uuid primary key references public.booking_requests,
  reported_at timestamptz not null,
  balance_method text not null default 'outstanding' check(balance_method in ('outstanding','cash','external')),
  reported_balance_cents integer not null default 0,
  customer_confirmed_at timestamptz,
  disputed_at timestamptz,
  finalized_at timestamptz
);
alter table booking_engine.v1_completion enable row level security;
revoke all on booking_engine.v1_completion from public,anon,authenticated,service_role;

create function booking_engine.v1_completion_signal() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.kind='completed' and exists(select from public.bookings b join booking_engine.v1_terms t
    on t.quote_id=b.active_quote_id where b.id=new.request_id) then
    insert into booking_engine.v1_completion(booking_id,reported_at) values(new.request_id,new.created_at) on conflict do nothing;
  end if;
  return new;
end $$;
create trigger favored_v1_completion after insert on public.booking_events for each row execute function booking_engine.v1_completion_signal();

create function booking_engine.v1_paid_state(wanted uuid) returns text
language sql stable set search_path='' as $$
  select case when x.disputed_at is not null or trust_ops.financial_hold(wanted) then 'disputed'
    when total.deposit_count>0 and total.principal>=t.principal_cents then 'provider_verified'
    when x.balance_method in ('cash','external') and total.deposit_count>0
      and total.principal+x.reported_balance_cents>=t.principal_cents then x.balance_method
    else 'outstanding' end
  from booking_engine.v1_completion x join public.bookings b on b.id=x.booking_id
  join booking_engine.v1_terms t on t.quote_id=b.active_quote_id
  cross join lateral (
    select count(*) filter(where c.phase='deposit') as deposit_count,
      coalesce(sum(c.gross-case when c.phase='deposit' then s.protection else 0 end),0) as principal
    from stripe_sandbox.charges c join stripe_sandbox.checkouts k on k.id=c.checkout_id
    join stripe_sandbox.snapshots s on s.id=k.snapshot_id
    where c.booking_id=x.booking_id and c.disposition='accepted'
  ) total where x.booking_id=wanted;
$$;

create function booking_engine.finalize_v1_completion(wanted uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update booking_engine.v1_completion set finalized_at=clock_timestamp()
    where booking_id=wanted and finalized_at is null and disputed_at is null
      and (customer_confirmed_at is not null or reported_at+interval '48 hours'<=clock_timestamp())
      and booking_engine.v1_paid_state(wanted) in ('cash','external','provider_verified');
  if not found then return false; end if;
  perform platform_ops.refresh_welcome_reward(wanted);
  return true;
end $$;

create function booking_engine.finalize_due_v1_completions() returns integer
language plpgsql security definer set search_path='' as $$
declare wanted uuid; total integer:=0;
begin
  for wanted in select booking_id from booking_engine.v1_completion
    where finalized_at is null and disputed_at is null and reported_at+interval '48 hours'<=clock_timestamp()
      and booking_engine.v1_paid_state(booking_id) in ('cash','external','provider_verified')
    order by reported_at limit 100 for update skip locked
  loop
    if booking_engine.finalize_v1_completion(wanted) then total:=total+1; end if;
  end loop;
  return total;
end $$;
revoke all on function booking_engine.finalize_due_v1_completions() from public,anon,authenticated,service_role;
grant usage on schema booking_engine to beauty_sandbox_worker;
grant execute on function booking_engine.finalize_due_v1_completions() to beauty_sandbox_worker;

create function public.favored_v1_completion(wanted uuid, command text, method text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); r public.booking_requests; x booking_engine.v1_completion;
  professional uuid; paid integer; agreed integer;
begin
  select * into r from public.booking_requests where id=wanted for update;
  select owner_id into professional from public.businesses where id=r.business_id;
  if r.id is null or actor not in (r.customer_id,professional) then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  select * into x from booking_engine.v1_completion where booking_id=wanted for update;
  if x.booking_id is null then return null; end if;
  if command='read' then
    return to_jsonb(x)||jsonb_build_object('paid_state',booking_engine.v1_paid_state(wanted));
  end if;
  if command='external-balance' and actor=professional and method in ('cash','external','outstanding') and x.finalized_at is null then
    if method<>'outstanding' and exists(select from stripe_sandbox.checkouts ck
      join stripe_sandbox.snapshots s on s.id=ck.snapshot_id where s.booking_id=wanted and ck.phase='balance'
      and ck.status in ('creating','open','captured','review')) then
      raise exception 'Resolve the existing Stripe balance Checkout before recording an external payment.' using errcode='22023';
    end if;
    select principal_cents into agreed from booking_engine.v1_terms t join public.bookings b on b.active_quote_id=t.quote_id where b.id=wanted;
    select coalesce(sum(c.gross-case when c.phase='deposit' then s.protection else 0 end),0) into paid
      from stripe_sandbox.charges c join stripe_sandbox.checkouts k on k.id=c.checkout_id
      join stripe_sandbox.snapshots s on s.id=k.snapshot_id where c.booking_id=wanted and c.disposition='accepted';
    update booking_engine.v1_completion set balance_method=method,
      reported_balance_cents=case when method='outstanding' then 0 else greatest(0,agreed-paid) end,
      customer_confirmed_at=null where booking_id=wanted;
  elsif command='confirm' and actor=r.customer_id and x.disputed_at is null and x.finalized_at is null
    and booking_engine.v1_paid_state(wanted)<>'outstanding' then
    update booking_engine.v1_completion set customer_confirmed_at=clock_timestamp() where booking_id=wanted;
  elsif command='dispute' and actor=r.customer_id and x.disputed_at is null then
    update booking_engine.v1_completion set disputed_at=clock_timestamp() where booking_id=wanted;
  else
    raise exception 'Completion action unavailable.' using errcode='22023';
  end if;
  perform booking_engine.finalize_v1_completion(wanted);
  perform platform_ops.refresh_welcome_reward(wanted);
  return jsonb_build_object('saved',true);
end $$;
revoke all on function public.favored_v1_completion(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_completion(uuid,text,text) to authenticated;

-- Legacy test and historical appointments retain their established qualification.
-- V1 pilot appointments can qualify after the external-balance review window.
alter function platform_ops.refresh_welcome_reward(uuid) rename to refresh_legacy_welcome_reward;
create function platform_ops.refresh_welcome_reward(wanted uuid) returns void
language plpgsql security definer set search_path='' as $$
declare who uuid; eligible boolean; qualifying integer;
begin
  select r.customer_id into who from public.booking_requests r where r.id=wanted;
  if not exists(select from booking_engine.v1_completion where booking_id=wanted) then
    perform platform_ops.refresh_legacy_welcome_reward(wanted);
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(who::text,8274));
  select exists(
    select from booking_engine.v1_completion x join stripe_sandbox.payment_routes route on route.booking_id=x.booking_id
    join stripe_sandbox.charges c on c.booking_id=x.booking_id and c.phase='deposit' and c.disposition='accepted'
    join stripe_sandbox.checkouts k on k.id=c.checkout_id join stripe_sandbox.snapshots s on s.id=k.snapshot_id
    where x.booking_id=wanted and x.finalized_at is not null and x.disputed_at is null
      and route.architecture='direct_v1' and s.protection=299 and c.external_refunded<c.gross
      and booking_engine.v1_paid_state(wanted) in ('provider_verified','cash','external')
      and not exists(select from stripe_sandbox.charges q join stripe_sandbox.disputes d on d.charge_id=q.id
       where q.booking_id=wanted and d.status not in ('won','warning_closed'))
      and not exists(select from trust_ops.cases c1 where c1.booking_id=wanted and c1.status='resolved'
        and c1.outcome in ('fraud','fraud_confirmed'))
  ) into eligible;
  insert into platform_ops.welcome_reward_progress(booking_id,customer_id,qualifies) values(wanted,who,eligible)
    on conflict(booking_id) do update set qualifies=excluded.qualifies,checked_at=clock_timestamp()
    where welcome_reward_progress.qualifies is distinct from excluded.qualifies;
  select count(*) into qualifying from platform_ops.welcome_reward_progress where customer_id=who and qualifies;
  insert into platform_ops.welcome_rewards(customer_id,state,earned_at)
    values(who,case when qualifying>=5 then 'earned' else 'pending' end,case when qualifying>=5 then clock_timestamp() end)
  on conflict(customer_id) do update set
    state=case when qualifying>=5 then 'earned' when welcome_rewards.earned_at is not null then 'reversed' else 'pending' end,
    earned_at=coalesce(welcome_rewards.earned_at,excluded.earned_at),updated_at=clock_timestamp()
    where welcome_rewards.state not in ('reserved','redeemed');
end $$;
revoke all on function platform_ops.refresh_welcome_reward(uuid) from public,anon,authenticated,service_role;

-- Prevent a second Stripe balance payment after cash or external payment has
-- been reported. Existing signed Checkout captures still reconcile.
create function stripe_sandbox.v1_balance_method_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.phase='balance' and exists(select from booking_engine.v1_completion c
      join stripe_sandbox.snapshots s on s.booking_id=c.booking_id
      where s.id=new.snapshot_id and (c.balance_method<>'outstanding' or c.disputed_at is not null)) then
    raise exception 'The balance or completion report requires review before Stripe Checkout.' using errcode='22023';
  end if;
  return new;
end $$;
create trigger favored_v1_balance_method before insert on stripe_sandbox.checkouts
for each row execute function stripe_sandbox.v1_balance_method_guard();

-- Protect held or actively disputed individual photos in the existing purger.
create function favored_legal.reference_protected(attachment uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select from trust_ops.messages m where m.attachment=$1 and
    (exists(select from favored_legal.holds h where h.booking_id=m.booking_id and h.released_at is null)
      or exists(select from trust_ops.cases c where c.booking_id=m.booking_id and c.status in ('open','review','refund_queued'))));
$$;
create or replace function platform_ops.purge_expired_attachments() returns integer
language plpgsql security definer set search_path='' as $$
declare deleted integer:=0; removed integer:=0;
begin
  if to_regclass('storage.objects') is not null then
    delete from storage.objects o using trust_ops.attachments a where o.bucket_id='booking-attachments'
      and a.storage_path=o.name and a.retention_until<=clock_timestamp() and not favored_legal.reference_protected(a.id);
    get diagnostics removed=row_count;
  end if;
  delete from trust_ops.attachments a where a.retention_until<=clock_timestamp() and not favored_legal.reference_protected(a.id);
  get diagnostics deleted=row_count;
  return deleted+removed;
end $$;

revoke execute on all functions in schema favored_legal from public,anon,authenticated,service_role;
revoke execute on function booking_engine.v1_service_scope(public.services,public.businesses),
  booking_engine.v1_pilot(uuid),booking_engine.v1_service_available(uuid,uuid,timestamptz),
  booking_engine.assert_v1_service(uuid,uuid,timestamptz), booking_engine.v1_service_guard(),
  booking_engine.freeze_v1_terms(), booking_engine.v1_record_cancellation(), booking_engine.v1_request_restrictions(),
  booking_engine.v1_guard_no_show(),booking_engine.v1_completion_signal(),booking_engine.v1_paid_state(uuid),
  booking_engine.finalize_v1_completion(uuid),stripe_sandbox.v1_balance_method_guard()
  from public,anon,authenticated,service_role;

create function public.favored_v1_legal_contact() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('legal_email',e.legal_email,'privacy_email',e.privacy_email)
  from favored_legal.operating_entities e join favored_legal.current_documents() d on d.operating_entity_id=e.id
  where e.effective_at<=statement_timestamp() order by e.effective_at desc limit 1;
$$;
revoke all on function public.favored_v1_legal_contact() from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_legal_contact() to anon,authenticated;

create or replace function public.favored_legal_public(scope text default null) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('id',d.id,'slug',d.slug,'version',d.version,'title',d.title,'summary',d.summary,
      'effective_at',d.effective_at,'current',c.id is not null)
      || case when scope is null then jsonb_build_object('body',d.body,'operating_entity',e.registered_name) else '{}'::jsonb end
    order by d.slug,d.effective_at desc),'[]'::jsonb)
  from favored_legal.documents d
  left join favored_legal.current_documents() c on c.id=d.id
  left join favored_legal.operating_entities e on e.id=d.operating_entity_id
  where d.effective_at <= statement_timestamp()
    and (scope is null or d.id in (select id from favored_legal.requirements(scope)));
$$;

create or replace function booking_engine.validate_stylist_policy(terms jsonb) returns void
language plpgsql immutable set search_path='' as $$
declare field record; cap integer;
begin
  if jsonb_typeof(terms) is distinct from 'object' or octet_length(terms::text)>18000 then
    raise exception 'Invalid policy.' using errcode='22023'; end if;
  for field in select * from jsonb_each(terms) loop
    cap:=case field.key
      when 'deposit_forfeiture_cents' then 999999 when 'deposit_cents' then 999999 when 'deposit_percent' then 100
      when 'cancellation_hours' then 168 when 'reschedule_hours' then 168 when 'reschedule_fee_cents' then 999999
      when 'late_minutes' then 120 when 'late_fee_cents' then 999999 when 'late_cancel_minutes' then 240
      when 'dropoff_hours' then 168 when 'minimum_hair_inches' then 80 when 'rebook_days' then 365 else null end;
    if cap is not null then
      if jsonb_typeof(field.value)<>'number' or field.value::text !~ '^[0-9]{1,6}$'
        or (field.value::text)::integer not between 1 and cap then raise exception 'Invalid policy amount or deadline.' using errcode='22023'; end if;
    elsif field.key in ('washed_hair','blow_dried','detangled','consultation','reference_photo','enabled') then
      if jsonb_typeof(field.value)<>'boolean' then raise exception 'Invalid policy option.' using errcode='22023'; end if;
    elsif field.key in ('refund_conditions','preparation','dropoff_instructions','materials','guests','reschedule_conditions',
      'stylist_cancellation','product_restrictions','exceptions') then
      if jsonb_typeof(field.value)<>'string' or length(field.value#>>'{}')>500 then raise exception 'Invalid policy instructions.' using errcode='22023'; end if;
    else raise exception 'Unknown policy field.' using errcode='22023';
    end if;
  end loop;
  if (terms ? 'deposit_cents' and terms ? 'deposit_percent')
    or (terms ? 'late_fee_cents' and not terms ? 'late_minutes')
    or (terms ? 'late_cancel_minutes' and coalesce((terms->>'late_minutes')::int,0)>=(terms->>'late_cancel_minutes')::int)
    or (terms ? 'dropoff_hours' and nullif(btrim(terms->>'dropoff_instructions'),'') is null) then
    raise exception 'Resolve conflicting deposits, grace periods or drop-off instructions.' using errcode='22023';
  end if;
end $$;


create function booking_engine.v1_offer_policy_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare terms jsonb;
begin
  if not exists(select from public.booking_requests r where r.id=new.request_id and booking_engine.v1_pilot(r.business_id)) then
    return new;
  end if;
  select policy into terms from booking_engine.quote_guidance where quote_id=new.id;
  if coalesce((terms->>'cancellation_hours')::integer,48) not in (12,24,48,72,168)
    or new.cancellation_terms ~* '(non.?refundable|no refunds|all deposits (are )?final)'
    or coalesce(terms->>'refund_conditions','') ~* '(non.?refundable|no refunds|all deposits (are )?final)'
    or terms ? 'reschedule_fee_cents'
    or coalesce((terms->>'late_fee_cents')::integer,0)>booking_engine.v1_late_fee(2500,new.labor_cents+new.materials_cents) then
    raise exception 'Review the current cancellation policy or late fee before offering this appointment.' using errcode='22023';
  end if;
  return new;
end $$;
create trigger zz_favored_v1_offer_policy after insert on public.booking_quotes
for each row execute function booking_engine.v1_offer_policy_guard();
revoke all on function booking_engine.v1_offer_policy_guard() from public,anon,authenticated,service_role;

-- Add a prospective adult attestation without storing birth dates. Historic
-- accounts may attest on demand before making new covered appointments.
create table favored_legal.adult_attestations (
  account_id uuid primary key,
  accepted_at timestamptz not null default clock_timestamp()
);
alter table favored_legal.adult_attestations enable row level security;
create function favored_legal.registration_adult_attestation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if not new.is_anonymous and new.raw_user_meta_data->'favored_adult'='true'::jsonb then
    insert into favored_legal.adult_attestations(account_id) values(new.id) on conflict do nothing;
    new.raw_user_meta_data:=new.raw_user_meta_data-'favored_adult';
  end if;
  return new;
end $$;
create trigger favored_adult_signup before insert on auth.users
for each row execute function favored_legal.registration_adult_attestation();
revoke all on function favored_legal.registration_adult_attestation() from public,anon,authenticated,service_role;

create function public.favored_v1_attest_adult(attested boolean) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  if attested is distinct from true then raise exception 'Adult eligibility must be affirmed.' using errcode='22023'; end if;
  insert into favored_legal.adult_attestations(account_id) values(actor) on conflict do nothing;
end $$;
revoke all on function public.favored_v1_attest_adult(boolean) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_attest_adult(boolean) to authenticated;

create function booking_engine.v1_require_adult(who uuid) returns void language plpgsql set search_path='' as $$
begin
  if not exists(select from favored_legal.adult_attestations a where a.account_id=who) then
    raise exception 'Confirm adult eligibility in your account before booking with this studio.' using errcode='42501';
  end if;
end $$;
revoke all on function booking_engine.v1_require_adult(uuid) from public,anon,authenticated,service_role;

create function booking_engine.v1_adult_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare studio uuid; account uuid;
begin
  case tg_table_name
    when 'booking_requests' then studio:=new.business_id; account:=new.customer_id;
    when 'events' then studio:=new.business_id; account:=new.organizer_id;
    when 'quote_consents' then
      select e.business_id into studio from group_ops.quotes q join group_ops.events e on e.id=q.event_id where q.id=new.quote_id;
      account:=new.actor_id;
    when 'representatives' then
      select e.business_id into studio from group_ops.events e where e.id=new.event_id;
      account:=new.actor_id;
  end case;
  if booking_engine.v1_pilot(studio) then perform booking_engine.v1_require_adult(account); end if;
  return new;
end $$;
create trigger favored_v1_adult_customer before insert on public.booking_requests for each row execute function booking_engine.v1_adult_guard();
create trigger favored_v1_adult_group before insert on group_ops.events for each row execute function booking_engine.v1_adult_guard();
create trigger favored_v1_adult_participant before insert on group_pay.quote_consents for each row execute function booking_engine.v1_adult_guard();
create trigger favored_v1_adult_guardian before insert or update on group_pay.representatives for each row execute function booking_engine.v1_adult_guard();
revoke all on function booking_engine.v1_adult_guard() from public,anon,authenticated,service_role;

create table booking_engine.v1_reschedules (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.booking_requests,
  original_quote uuid not null references public.booking_quotes,
  requested_start timestamptz not null,
  submitted_at timestamptz not null default clock_timestamp(),
  state text not null check(state in ('pending','free_confirmed','approved','declined','superseded')),
  unique(booking_id,original_quote,requested_start)
);
alter table booking_engine.v1_reschedules enable row level security;
revoke all on booking_engine.v1_reschedules from public,anon,authenticated,service_role;

create or replace function booking_engine.enforce_reschedule_cutoff() returns trigger
language plpgsql security definer set search_path='' as $$
declare start_time timestamptz; notice_hours integer; reference uuid;
begin
  if tg_table_name='booking_quotes' then
    select b.active_quote_id,b.starts_at,(a.policy->>'reschedule_hours')::integer into reference,start_time,notice_hours
    from public.bookings b left join booking_engine.policy_acceptances a on a.quote_id=b.active_quote_id where b.id=new.request_id;
  else
    if new.active_quote_id is not distinct from old.active_quote_id then return new; end if;
    reference:=old.active_quote_id;
    start_time:=old.starts_at;
    select (policy->>'reschedule_hours')::integer into notice_hours
      from booking_engine.policy_acceptances where quote_id=reference;
  end if;
  -- V1 allows a late change only through the established mutually accepted
  -- offer path. The self-serve RPC checks its own free-reschedule cutoff.
  if not exists(select from booking_engine.v1_terms where quote_id=reference)
    and notice_hours is not null and clock_timestamp()>start_time-make_interval(hours=>notice_hours) then
    raise exception 'The accepted rescheduling cutoff has passed.' using errcode='22023';
  end if;
  return new;
end $$;

create function public.favored_v1_reschedule(wanted uuid, starts timestamptz, operation uuid) returns text
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); r public.booking_requests; b public.bookings; sibling public.booking_quotes;
  t booking_engine.v1_terms; span tstzrange; prior_id uuid; moved uuid; hold_until timestamptz;
  notice integer; now_at timestamptz:=clock_timestamp(); next_version integer; professional uuid;
begin
  r:=booking_engine.lock_request(wanted,actor);
  if r.customer_id<>actor or r.status<>'confirmed' or starts is null or operation is null or starts<=now_at then
    raise exception 'Choose a future time for your confirmed appointment.' using errcode='42501';
  end if;
  select * into b from public.bookings where id=wanted;
  select * into t from booking_engine.v1_terms where quote_id=b.active_quote_id;
  if t.quote_id is null or b.starts_at<=now_at or b.starts_at=starts then
    raise exception 'This appointment cannot be moved through this workflow.' using errcode='22023';
  end if;
  if exists(select from booking_engine.v1_reschedules v where v.id=operation and v.booking_id=wanted) then
    return (select v.state from booking_engine.v1_reschedules v where v.id=operation);
  end if;
  select * into sibling from public.booking_quotes where id=b.active_quote_id;
  notice:=coalesce((t.policy->>'reschedule_hours')::int,t.cancellation_hours);
  span:=tstzrange(starts,starts+make_interval(mins=>sibling.duration_minutes+sibling.buffer_minutes),'[)');
  perform booking_engine.assert_v1_service(r.business_id,r.service_id,starts);
  if r.pending_quote_id is not null or now_at>booking_engine.v1_deadline(b.starts_at,t.accepted_at,notice)
    or exists(select from public.booking_events e where e.request_id=wanted and e.kind='rescheduled')
    or not (booking_engine.open_ranges(r.business_id,r.timezone,lower(span),upper(span)) @> span)
    or not booking_engine.fits(r.business_id,span,wanted) then
    insert into booking_engine.v1_reschedules(id,booking_id,original_quote,requested_start,state)
      values(operation,wanted,b.active_quote_id,starts,'pending') on conflict(booking_id,original_quote,requested_start) do nothing;
    select owner_id into professional from public.businesses where id=r.business_id;
    perform platform_ops.enqueue_notification(professional,'email','reschedule','v1:reschedule:'||wanted||':'||extract(epoch from starts)::bigint,
      jsonb_build_object('booking_id',wanted,'message','A customer requested a different time. Their original appointment stays confirmed.'));
    return 'pending';
  end if;

  select coalesce(max(version),0)+1 into next_version from public.booking_quotes where request_id=wanted;
  hold_until:=least(starts,b.starts_at,now_at+interval '15 minutes');
  insert into public.booking_quotes(request_id,operation_id,version,starts_at,timezone,duration_minutes,buffer_minutes,
    labor_cents,materials_cents,currency,cancellation_terms,share_address,expires_at)
  values(wanted,operation,next_version,starts,sibling.timezone,sibling.duration_minutes,sibling.buffer_minutes,
    sibling.labor_cents,sibling.materials_cents,sibling.currency,sibling.cancellation_terms,sibling.share_address,hold_until)
  returning id into prior_id;
  insert into booking_engine.quote_addresses(quote_id,exact_address)
    select prior_id,exact_address from booking_engine.quote_addresses where quote_id=b.active_quote_id;
  insert into public.booking_reservations(business_id,request_id,quote_id,occupied,status,expires_at)
    values(r.business_id,wanted,prior_id,span,'held',hold_until);
  update public.booking_requests set pending_quote_id=prior_id where id=wanted;
  moved:=booking_engine.quote_accept(wanted,prior_id);
  if moved is null then raise exception 'The replacement slot is no longer available.' using errcode='23P01'; end if;
  insert into booking_engine.v1_reschedules(id,booking_id,original_quote,requested_start,state)
    values(operation,wanted,b.active_quote_id,starts,'free_confirmed');
  return 'free_confirmed';
end $$;
revoke all on function public.favored_v1_reschedule(uuid,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_reschedule(uuid,timestamptz,uuid) to authenticated;

create function public.favored_v1_reschedule_requests(wanted uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  if trust_ops.participant(wanted,actor) is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(v order by v.submitted_at desc),'[]') from booking_engine.v1_reschedules v where booking_id=wanted);
end $$;
revoke all on function public.favored_v1_reschedule_requests(uuid) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_reschedule_requests(uuid) to authenticated;

create function public.favored_v1_decline_reschedule(wanted uuid, request_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); customer uuid;
begin
  if trust_ops.participant(wanted,actor) is distinct from 'stylist' then
    raise exception 'Appointment unavailable.' using errcode='42501';
  end if;
  update booking_engine.v1_reschedules set state='declined' where id=request_id and booking_id=wanted and state='pending';
  if not found then raise exception 'Request is unavailable.' using errcode='22023'; end if;
  select customer_id into customer from public.booking_requests where id=wanted;
  perform platform_ops.enqueue_notification(customer,'email','reschedule','v1:reschedule-declined:'||request_id,
    jsonb_build_object('booking_id',wanted,'message','Your reschedule request was declined. Your original appointment stays confirmed.'));
end $$;
revoke all on function public.favored_v1_decline_reschedule(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_decline_reschedule(uuid,uuid) to authenticated;

create function booking_engine.v1_reschedule_decision() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.kind='rescheduled' then
    update booking_engine.v1_reschedules r set state=case when r.requested_start=q.starts_at then 'approved' else 'superseded' end
      from public.booking_quotes q where q.id=new.quote_id and r.booking_id=new.request_id and r.state='pending';
  end if;
  return new;
end $$;
create trigger favored_v1_reschedule_decision after insert on public.booking_events for each row execute function booking_engine.v1_reschedule_decision();
revoke all on function booking_engine.v1_reschedule_decision() from public,anon,authenticated,service_role;

create table group_pay.v1_place_terms (
  quote_id uuid not null,
  guest_id uuid not null,
  accepted_at timestamptz not null,
  deadline timestamptz not null,
  principal_cents integer not null,
  forfeiture_cents integer not null,
  policy jsonb not null,
  primary key(quote_id,guest_id),
  foreign key(quote_id,guest_id) references group_ops.quote_items(quote_id,guest_id)
);
alter table group_pay.v1_place_terms enable row level security;
revoke all on group_pay.v1_place_terms from public,anon,authenticated,service_role;

create function group_pay.freeze_v1_place() returns trigger language plpgsql security definer set search_path='' as $$
declare item group_ops.quote_items; policy jsonb; hours integer; studio uuid;
begin
  select * into item from group_ops.quote_items where quote_id=new.quote_id and guest_id=new.guest_id;
  select business_id into studio from group_ops.events where id=item.event_id;
  if not booking_engine.v1_pilot(studio) then return new; end if;
  select p.policy into policy from group_ops.policy_snapshots p where p.quote_id=new.quote_id and p.guest_id=new.guest_id;
  hours:=coalesce((policy->>'cancellation_hours')::int,48);
  if hours not in (12,24,48,72,168) or policy ? 'reschedule_fee_cents' then
    raise exception 'This participant policy requires migration review.' using errcode='22023';
  end if;
  insert into group_pay.v1_place_terms values(new.quote_id,new.guest_id,new.accepted_at,
    booking_engine.v1_deadline(item.starts_at,new.accepted_at,hours), item.labor_cents+item.materials_cents,
    coalesce((policy->>'deposit_forfeiture_cents')::int,0),coalesce(policy,'{}')) on conflict do nothing;
  return new;
end $$;
create trigger favored_v1_group_terms after insert on group_pay.quote_consents for each row execute function group_pay.freeze_v1_place();
revoke all on function group_pay.freeze_v1_place() from public,anon,authenticated,service_role;

alter table group_pay.refund_jobs drop constraint refund_jobs_check;
alter table group_pay.refund_jobs add constraint refund_jobs_check
  check (allocation_fee_cents between 0 and 999 and allocation_fee_cents<=cents);

create table group_pay.v1_place_refund_basis (
  job_id uuid primary key references group_pay.refund_jobs,
  charge_id text not null references group_pay.charges,
  guest_id uuid not null references group_ops.guests,
  payer_id uuid not null,
  principal_refund integer not null check(principal_refund>=0),
  fee_refund integer not null check(fee_refund>=0)
);
alter table group_pay.v1_place_refund_basis enable row level security;
revoke all on group_pay.v1_place_refund_basis from public,anon,authenticated,service_role;

create function group_pay.v1_cancel_place(wanted uuid, place uuid, professional_cancel boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; agreement group_pay.v1_place_terms;
  line record; paid integer; retain integer; held integer; principal integer; fee integer; reserved uuid; review uuid;
  submitted timestamptz; full_return boolean; total_principal integer:=0; total_fee integer:=0;
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into agreement from group_pay.v1_place_terms where quote_id=e.accepted_quote and guest_id=place;
  if agreement.quote_id is null then return false; end if;
  if exists(select from group_pay.cancellation_cases where event_id=wanted and guest_id=place) then return true; end if;
  select coalesce(g.cancellation_requested_at,clock_timestamp()) into submitted from group_ops.guests g where g.id=place and g.event_id=wanted;
  full_return:=professional_cancel or submitted<=agreement.deadline;
  select coalesce(sum(a.cents),0) into paid from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
    where a.event_id=wanted and a.guest_id=place and a.phase='deposit' and c.disposition='accepted';
  retain:=case when full_return then 0 else booking_engine.v1_forfeiture(agreement.forfeiture_cents,paid,agreement.principal_cents) end;
  for line in
    select a.*,k.quote_id,c.disputed_cents
    from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id join group_pay.checkouts k on k.id=c.checkout_id
    where a.event_id=wanted and a.guest_id=place and a.phase='deposit' and a.payer_id=k.payer_id and c.disposition='accepted'
      and not exists(select from group_pay.completions where event_id=wanted and guest_id=place)
    order by a.charge_id for update of c
  loop
    held:=least(line.cents,retain); retain:=retain-held;
    principal:=line.cents-held; fee:=case when full_return then line.booking_fee_cents else 0 end;
    total_principal:=total_principal+principal; total_fee:=total_fee+fee;
    if principal+fee=0 or line.disputed_cents>0 or exists(select from group_pay.refund_jobs j where j.charge_id=line.charge_id
      and (j.allocation_fee_cents is null or j.guest_id=place)) then continue; end if;
    reserved:=gen_random_uuid();
    insert into platform_ops.finance_reviews(event_id,subject_kind,subject_id,requested_by,requested_cents,reason)
      values(wanted,'group_refund',reserved::text,actor,principal+fee,'Review the frozen V1 participant cancellation and original fee allocation.')
      returning id into review;
    insert into platform_ops.finance_review_events(review_id,actor_id,action,note)
      values(review,actor,'submitted','Reserved refund against the original payer allocation.');
    insert into group_pay.refund_jobs(id,charge_id,cents,reason,source_quote,guest_id,phase,finance_review_id,allocation_fee_cents)
      values(reserved,line.charge_id,principal+fee,'approved_adjustment',line.quote_id,place,'deposit',review,fee);
    insert into group_pay.v1_place_refund_basis values(reserved,line.charge_id,place,line.payer_id,principal,fee);
  end loop;
  insert into group_pay.cancellation_cases(event_id,guest_id,policy_quote,actor_id,outcome,status,deposit_cents,fee_cents,occurred_at,cutoff_at)
    values(wanted,place,e.accepted_quote,actor,case when full_return then 'guest_timely_refund' else 'guest_late_review' end,
      'pending_human_review',total_principal,total_fee,submitted,agreement.deadline);
  return true;
end $$;
revoke all on function group_pay.v1_cancel_place(uuid,uuid,boolean) from public,anon,authenticated,service_role;

alter function group_pay.request_direct_refunds(uuid,uuid) rename to request_legacy_direct_refunds;
create function group_pay.request_direct_refunds(wanted uuid, place uuid) returns void
language plpgsql security definer set search_path='' as $$
declare event group_ops.events; recipient uuid; professional boolean; used_v1 boolean:=false;
begin
  if place is not null then
    if not group_pay.v1_cancel_place(wanted,place,false) then perform group_pay.request_legacy_direct_refunds(wanted,place); end if;
    return;
  end if;
  select * into event from group_ops.events where id=wanted;
  select owner_id=booking_engine.actor() into professional from public.businesses where id=event.business_id;
  if event.status='cancelled' and professional then
    for recipient in select guest_id from group_pay.v1_place_terms where quote_id=event.accepted_quote order by guest_id loop
      if group_pay.v1_cancel_place(wanted,recipient,true) then used_v1:=true; end if;
    end loop;
  end if;
  if not used_v1 then perform group_pay.request_legacy_direct_refunds(wanted,place); end if;
end $$;
revoke all on function group_pay.request_direct_refunds(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function group_pay.direct_refund_approved(wanted uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select from group_pay.refund_jobs j join platform_ops.finance_reviews review on review.id=j.finance_review_id
    join group_pay.charges c on c.id=j.charge_id join group_pay.checkouts k on k.id=c.checkout_id
    join group_ops.quotes q on q.id=k.quote_id
    left join group_pay.v1_place_refund_basis basis on basis.job_id=j.id
    where j.id=wanted and q.merchant_account_id is not null and review.status='approved'
      and review.decision_by is not null and review.decision_by<>review.requested_by
      and review.subject_kind='group_refund' and review.event_id=k.event_id and review.requested_cents=j.cents
      and ((j.allocation_fee_cents is null and review.subject_id=c.id) or
        (j.allocation_fee_cents is not null and review.subject_id=j.id::text and k.quote_id=j.source_quote
          and exists(select from group_pay.allocations a where a.charge_id=c.id and a.event_id=k.event_id
            and a.guest_id=j.guest_id and a.phase=j.phase and a.payer_id=k.payer_id
            and (case when basis.job_id is null then
              a.booking_fee_cents=j.allocation_fee_cents and a.cents+a.booking_fee_cents=j.cents
              else basis.charge_id=a.charge_id and basis.guest_id=a.guest_id and basis.payer_id=a.payer_id
                and basis.fee_refund=j.allocation_fee_cents and basis.fee_refund<=a.booking_fee_cents
                and basis.principal_refund<=a.cents and basis.principal_refund+basis.fee_refund=j.cents end))
          and not exists(select from group_pay.refund_jobs other where other.charge_id=c.id
            and other.id<>j.id and other.allocation_fee_cents is null)))
  );
$$;

create function group_ops.v1_guard_amendment() returns trigger language plpgsql security definer set search_path='' as $$
declare studio uuid; service uuid;
begin
  if tg_op='UPDATE' and new.decision is distinct from 'accepted' then return new; end if;
  select e.business_id,g.service_id into studio,service from group_ops.events e join group_ops.guests g on g.event_id=e.id
    where e.id=new.event_id and g.id=new.guest_id;
  perform booking_engine.assert_v1_service(studio,service,new.revised_start);
  return new;
end $$;
create trigger favored_v1_group_amendment before insert or update of decision on group_ops.paid_amendments
for each row execute function group_ops.v1_guard_amendment();
revoke all on function group_ops.v1_guard_amendment() from public,anon,authenticated,service_role;

-- Keep group organisers from cancelling other adults' confirmed places.
create function group_ops.v1_guard_group_cancel() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status='cancelled' and old.status='confirmed' and booking_engine.v1_pilot(new.business_id)
    and auth.uid()=new.organizer_id and exists(select from group_ops.guests g where g.event_id=new.id and g.requested
      and not exists(select from group_pay.representatives r where r.event_id=g.event_id and r.guest_id=g.id
        and r.actor_id=new.organizer_id and g.guest_user is null)
      and g.guest_user is distinct from new.organizer_id) then
    raise exception 'Cancel only the participant appointments you are authorized to manage.' using errcode='42501';
  end if;
  return new;
end $$;
create trigger favored_v1_group_cancel before update of status on group_ops.events
for each row execute function group_ops.v1_guard_group_cancel();
revoke all on function group_ops.v1_guard_group_cancel() from public,anon,authenticated,service_role;

-- A confirmed instant booking may need prospective acceptance when it is
-- rescheduled. Initial confirmation of a paid instant booking stays unchanged.
create or replace function favored_legal.check_individual_acceptance() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.kind in ('accepted','rescheduled') and exists(select from public.booking_requests r
    where r.id=new.request_id and new.actor_id=r.customer_id and (not r.instant_checkout or new.kind='rescheduled')) then
    perform favored_legal.require_acceptance(new.actor_id,'individual',new.request_id);
  end if;
  return new;
end $$;
