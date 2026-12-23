-- Group scheduling is intentionally separate from individual payment and trust records.
create schema group_ops;
revoke all on schema group_ops from public, anon, authenticated, service_role;
grant usage on schema group_ops to authenticated;

create table group_ops.events (
  id uuid primary key,
  business_id uuid not null references public.businesses,
  organizer_id uuid not null references auth.users,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  occasion text not null check (occasion in ('wedding','birthday','family','prom','other')),
  location_hint text not null default '' check (char_length(location_hint)<=120),
  timezone text not null,
  proposed_start timestamptz not null,
  ready_by timestamptz check (ready_by>proposed_start),
  status text not null default 'requested' check (status in ('requested','confirmed','completed','declined','cancelled')),
  revision integer not null default 1 check (revision>0),
  declined_revision integer,
  accepted_quote uuid,
  offered_quote uuid,
  completed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique (business_id,id),
  check (status not in ('confirmed','completed') or accepted_quote is not null),
  check (status='requested' or status='confirmed' or offered_quote is null),
  check ((status='completed') = (completed_at is not null))
);
create index group_events_by_org on group_ops.events(organizer_id,created_at desc);
create index group_events_by_business on group_ops.events(business_id,proposed_start);

create table group_ops.guests (
  id uuid primary key,
  event_id uuid not null references group_ops.events,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  service_id uuid references public.services on delete set null,
  requested_service jsonb not null,
  requested boolean not null default true,
  position integer not null check (position between 1 and 12),
  organizer_intake text not null default '' check (char_length(organizer_intake)<=1000),
  private_intake text not null default '' check (char_length(private_intake)<=1000),
  guest_user uuid references auth.users,
  cancellation_requested_at timestamptz,
  unique(event_id,id),
  unique(event_id,guest_user),
  check (cancellation_requested_at is null or not requested)
);
create index group_guests_user_idx on group_ops.guests(guest_user,event_id);

create table group_ops.guest_links (
  guest_id uuid primary key references group_ops.guests,
  token_hash bytea not null unique,
  intended_email text not null,
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  revoked_at timestamptz
);

create table group_ops.quotes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references group_ops.events,
  version integer not null check(version>0),
  request_revision integer not null check (request_revision>0),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at>starts_at),
  occupied_until timestamptz not null check(occupied_until>=ends_at),
  ready_by timestamptz check (ready_by>=ends_at),
  location_hint text not null,
  terms text not null check (char_length(btrim(terms)) between 1 and 1000),
  labor_cents integer not null check(labor_cents>=0),
  materials_cents integer not null check(materials_cents>=0),
  protection_cents integer not null default 1299 check(protection_cents=1299),
  total_cents integer generated always as (labor_cents+materials_cents+protection_cents) stored,
  currency text not null default 'USD' check(currency='USD'),
  acquisition_source text not null default 'direct' check(acquisition_source='direct'),
  acquisition_cents integer not null default 0 check(acquisition_cents=0),
  commission_policy text not null default 'final_balance_first' check(commission_policy='final_balance_first'),
  expires_at timestamptz not null check (expires_at<=starts_at),
  created_at timestamptz not null default clock_timestamp(),
  unique(event_id,id),
  unique(event_id,version)
);
alter table group_ops.events
  add foreign key(id,accepted_quote) references group_ops.quotes(event_id,id),
  add foreign key(id,offered_quote) references group_ops.quotes(event_id,id);

create table group_ops.quote_items (
  event_id uuid not null,
  quote_id uuid not null,
  guest_id uuid not null,
  guest_name text not null,
  service_name text not null,
  position integer not null check (position between 1 and 12),
  starts_at timestamptz not null,
  ends_at timestamptz not null check(ends_at>starts_at),
  duration_minutes integer not null check(duration_minutes between 5 and 720),
  buffer_minutes integer not null check(buffer_minutes between 0 and 180),
  labor_cents integer not null check(labor_cents between 0 and 9999999),
  materials_cents integer not null check(materials_cents between 0 and 9999999),
  prep text not null default '' check(char_length(prep)<=1000),
  primary key(quote_id,guest_id),
  unique(quote_id,position),
  foreign key(event_id,quote_id) references group_ops.quotes(event_id,id),
  foreign key(event_id,guest_id) references group_ops.guests(event_id,id)
);

create table group_ops.reservations (
  business_id uuid not null,
  event_id uuid not null,
  quote_id uuid primary key,
  occupied tstzrange not null,
  status public.reservation_status not null,
  expires_at timestamptz,
  foreign key(business_id,event_id) references group_ops.events(business_id,id),
  foreign key(event_id,quote_id) references group_ops.quotes(event_id,id),
  check(not isempty(occupied) and lower_inc(occupied) and not upper_inc(occupied)
    and isfinite(lower(occupied)) and isfinite(upper(occupied)) and not lower_inf(occupied) and not upper_inf(occupied)),
  check(status<>'held' or expires_at is not null),
  exclude using gist (business_id with =, event_id with <>, occupied with &&) where(status in ('held','confirmed'))
);
create unique index group_one_hold on group_ops.reservations(event_id) where status='held';
create unique index group_one_confirmed on group_ops.reservations(event_id) where status='confirmed';
create index group_hold_expiry on group_ops.reservations(business_id,expires_at) where status='held';

create table group_ops.actions (
  operation_id uuid primary key,
  actor_id uuid not null references auth.users,
  event_id uuid not null references group_ops.events,
  command text not null,
  quote_id uuid references group_ops.quotes,
  guest_id uuid references group_ops.guests,
  created_at timestamptz not null default clock_timestamp()
);
create index group_actions_event_idx on group_ops.actions(event_id,created_at desc);

do $$
declare item record;
begin
  for item in select tablename from pg_tables where schemaname='group_ops' loop
    execute format('alter table group_ops.%I enable row level security',item.tablename);
    execute format('revoke all on group_ops.%I from public,anon,authenticated,service_role',item.tablename);
  end loop;
end;
$$;

create function group_ops.immutable() returns trigger language plpgsql set search_path='' as $$
begin
  raise exception 'Group agreement history is immutable.' using errcode='55000';
end;
$$;
create trigger group_quote_immutable before update or delete on group_ops.quotes
for each row execute function group_ops.immutable();
create trigger group_items_immutable before update or delete on group_ops.quote_items
for each row execute function group_ops.immutable();
create trigger group_actions_immutable before update or delete on group_ops.actions
for each row execute function group_ops.immutable();

-- Both engines take the same business row lock. A trigger also applies this check
-- to direct reservation writes, followed by each engine's own exclusion constraint.
create function group_ops.cross_capacity() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='released' then return new; end if;
  perform 1 from public.businesses where id=new.business_id for update;
  if tg_table_schema='group_ops' then
    if exists(select from public.booking_reservations r where r.business_id=new.business_id and r.occupied&&new.occupied
      and (r.status='confirmed' or (r.status='held' and r.expires_at>clock_timestamp()))) then
      raise exception 'This time overlaps an individual appointment.' using errcode='23P01';
    end if;
  elsif exists(select from group_ops.reservations r where r.business_id=new.business_id and r.occupied&&new.occupied
      and (r.status='confirmed' or (r.status='held' and r.expires_at>clock_timestamp()))) then
    raise exception 'This time overlaps a group appointment.' using errcode='23P01';
  end if;
  return new;
end;
$$;
create trigger group_checks_individual before insert or update on group_ops.reservations
for each row execute function group_ops.cross_capacity();
create trigger individual_checks_group before insert or update on public.booking_reservations
for each row execute function group_ops.cross_capacity();

create or replace function booking_engine.fits(for_business uuid, occupied tstzrange, except_request uuid)
returns boolean language sql volatile security definer set search_path='' as $$
  select not exists (
    select 1 from public.booking_reservations r
    where r.business_id=$1 and r.occupied&&$2 and r.request_id is distinct from $3
      and (r.status='confirmed' or (r.status='held' and r.expires_at>clock_timestamp()))
  ) and not exists (
    select 1 from group_ops.reservations r where r.business_id=$1 and r.occupied&&$2
      and (r.status='confirmed' or (r.status='held' and r.expires_at>clock_timestamp()))
  );
$$;
revoke execute on function booking_engine.fits(uuid,tstzrange,uuid) from public,anon,authenticated,service_role;

create function group_ops.wall_time(value text, zone text, occurrence text) returns timestamptz
language plpgsql stable set search_path='' as $$
declare wall timestamp; guess timestamptz; matches timestamptz[];
begin
  if value is null or value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$'
    or occurrence is null or occurrence not in ('first','second') then
    raise exception 'Choose a valid local date and time.' using errcode='22023';
  end if;
  wall:=value::timestamp;
  guess:=wall at time zone zone;
  select array_agg(t order by t) into matches
    from generate_series(guess-interval '3 hours',guess+interval '3 hours',interval '1 minute') t
    where (t at time zone zone)=wall;
  if matches is null or (occurrence='second' and cardinality(matches)<2) then
    raise exception 'This local time does not exist in the selected time zone occurrence.' using errcode='22023';
  end if;
  return matches[case when occurrence='second' then 2 else 1 end];
end;
$$;
create function group_ops.text_input(value text, limit_chars integer, required boolean default false) returns text
language plpgsql immutable set search_path='' as $$
begin
  if char_length(coalesce(btrim(value),''))>limit_chars or (required and coalesce(btrim(value),'')='') then
    raise exception 'Invalid group details.' using errcode='22023';
  end if;
  return coalesce(btrim(value),'');
end;
$$;
create function group_ops.role_for(e group_ops.events, actor uuid) returns text
language sql stable set search_path='' as $$
  select case when e.organizer_id=actor then 'organizer'
    when exists(select from public.businesses where id=e.business_id and owner_id=actor) then 'stylist'
    when exists(select from group_ops.guests g where g.event_id=e.id and g.guest_user=actor) then 'guest' end;
$$;
create function group_ops.clear_offer(wanted uuid) returns void
language sql set search_path='' as $$
  update group_ops.reservations set status='released' where event_id=wanted and status='held';
  update group_ops.events set offered_quote=null where id=wanted;
$$;
create function group_ops.roster(event_id uuid, business_id uuid, guests jsonb, minimum integer) returns void
language plpgsql set search_path='' as $$
declare line record; item public.services; stored uuid; snapshot jsonb;
begin
  if jsonb_typeof(guests) is distinct from 'array' then raise exception 'Enter the guest roster.' using errcode='22023'; end if;
  if jsonb_array_length(guests) not between minimum and 12 then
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

create function group_ops.write(command text, data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); operation uuid:=(data->>'operation')::uuid; wanted uuid:=(data->>'id')::uuid;
  e group_ops.events; b public.businesses; q group_ops.quotes; g group_ops.guests;
  existing group_ops.actions; member_role text; invitation group_ops.guest_links;
  start_time timestamptz; deadline timestamptz; ready timestamptz; cutoff timestamptz; span tstzrange;
  proposed jsonb; rows_expected integer; rows_matched integer; labor integer; materials integer;
  length_minutes integer; last_buffer integer; guest_ref uuid; quote_ref uuid; token text; email text;
begin
  if operation is null then raise exception 'Operation identifier required.' using errcode='22023'; end if;
  if command='create' then
    -- The organizer is the only writable link between an event and any future charge.
    b:=booking_engine.booking_business(data->>'slug',data->>'private'='true');
    if b.id is null then raise exception 'This profile is unavailable.' using errcode='42501'; end if;
    perform 1 from public.businesses where id=b.id for update;
    b:=booking_engine.booking_business(data->>'slug',data->>'private'='true');
    if b.id is null then raise exception 'This profile is unavailable.' using errcode='42501'; end if;
    if exists(select from group_ops.events where id=operation and organizer_id=actor and business_id=b.id) then
      return jsonb_build_object('id',operation);
    end if;
    start_time:=group_ops.wall_time(data->>'start',b.timezone,coalesce(data->>'startOccurrence','first'));
    if nullif(data->>'ready','') is not null then
      ready:=group_ops.wall_time(data->>'ready',b.timezone,coalesce(data->>'readyOccurrence','first'));
    end if;
    if not booking_engine.is_bookable(b.id,b.timezone,start_time) or ready<=start_time then
      raise exception 'Choose a future start within 90 days and a later ready-by time.' using errcode='22023';
    end if;
    insert into group_ops.events(id,business_id,organizer_id,title,occasion,timezone,location_hint,proposed_start,ready_by)
      values(operation,b.id,actor,group_ops.text_input(data->>'title',100,true),data->>'occasion',b.timezone,
        group_ops.text_input(data->>'location',120),start_time,ready);
    perform group_ops.roster(operation,b.id,data->'guests',2);
    insert into group_ops.actions(operation_id,actor_id,event_id,command) values(operation,actor,operation,'requested');
    return jsonb_build_object('id',operation);
  end if;

  if command='join' then
    token:=data->>'token';
    if token is null or token !~ '^[a-f0-9]{64}$' then raise exception 'This invitation is unavailable.' using errcode='42501'; end if;
    select gl.* into invitation from group_ops.guest_links gl where gl.token_hash=extensions.digest(token,'sha256');
    select event_id into wanted from group_ops.guests where id=invitation.guest_id;
  end if;
  select b1.* into b from public.businesses b1 join group_ops.events e1 on e1.business_id=b1.id
    where e1.id=wanted for update of b1;
  select * into e from group_ops.events where id=wanted for update;
  if e.id is null then raise exception 'Group booking unavailable.' using errcode='42501'; end if;
  member_role:=group_ops.role_for(e,actor);
  if command='join' then
    select * into invitation from group_ops.guest_links where token_hash=extensions.digest(token,'sha256') for update;
    select * into g from group_ops.guests where id=invitation.guest_id and event_id=e.id;
    select lower(u.email) into email from auth.users u where u.id=actor;
    if invitation.guest_id is null or invitation.intended_email is distinct from email or invitation.revoked_at is not null
      or g.id is null or not g.requested or e.status not in ('requested','confirmed') or e.proposed_start<=clock_timestamp()
      or exists(select from group_ops.quotes aq where aq.id=e.accepted_quote and aq.starts_at<=clock_timestamp()) then
      raise exception 'This invitation is unavailable.' using errcode='42501';
    end if;
    if g.guest_user=actor and invitation.redeemed_at is not null then return jsonb_build_object('id',e.id); end if;
    if invitation.expires_at<=clock_timestamp() or invitation.redeemed_at is not null or g.guest_user is not null then
      raise exception 'This invitation is unavailable.' using errcode='42501';
    end if;
    update group_ops.guests set guest_user=actor where id=g.id;
    update group_ops.guest_links set redeemed_at=clock_timestamp() where guest_id=g.id;
    insert into group_ops.actions(operation_id,actor_id,event_id,command,guest_id) values(operation,actor,e.id,'guest_joined',g.id);
    return jsonb_build_object('id',e.id);
  elsif member_role is null then
    raise exception 'Group booking unavailable.' using errcode='42501';
  end if;

  select * into existing from group_ops.actions where operation_id=operation;
  if existing.operation_id is not null then
    if existing.actor_id<>actor or existing.event_id<>e.id or existing.command<>command then
      raise exception 'Operation identifier already used.' using errcode='22023';
    end if;
    return jsonb_build_object('id',e.id,'quote',existing.quote_id);
  end if;
  select * into q from group_ops.quotes where id=e.accepted_quote;
  cutoff:=coalesce(q.starts_at,e.proposed_start);
  if e.status not in ('requested','confirmed') then
    raise exception 'This event is closed.' using errcode='22023';
  end if;

  if command='revise' and member_role='organizer' then
    if (e.accepted_quote is not null and cutoff<=clock_timestamp()) or (data->>'revision')::integer is distinct from e.revision then
      raise exception 'Reload the current event before making changes.' using errcode='22023';
    end if;
    start_time:=group_ops.wall_time(data->>'start',e.timezone,coalesce(data->>'startOccurrence','first'));
    if nullif(data->>'ready','') is not null then
      ready:=group_ops.wall_time(data->>'ready',e.timezone,coalesce(data->>'readyOccurrence','first'));
    end if;
    if not booking_engine.is_bookable(b.id,e.timezone,start_time) or ready<=start_time then
      raise exception 'Choose a future start and a later ready-by time.' using errcode='22023';
    end if;
    perform group_ops.roster(e.id,b.id,data->'guests',1);
    perform group_ops.clear_offer(e.id);
    update group_ops.events set proposed_start=start_time, ready_by=ready,revision=revision+1,
      location_hint=group_ops.text_input(data->>'location',120) where id=e.id;
  elsif command='offer' and member_role='stylist' then
    if b.status='suspended' or e.declined_revision=e.revision or (e.accepted_quote is not null and cutoff<=clock_timestamp())
      or (data->>'revision')::integer is distinct from e.revision then
      raise exception 'Reload the latest request before offering a quote.' using errcode='22023';
    end if;
    start_time:=group_ops.wall_time(data->>'start',e.timezone,coalesce(data->>'startOccurrence','first'));
    if not booking_engine.is_bookable(b.id,e.timezone,start_time) then
      raise exception 'Choose a future start on a quarter-hour boundary.' using errcode='22023';
    end if;
    proposed:=data->'items';
    if jsonb_typeof(proposed) is distinct from 'array' or jsonb_array_length(proposed) not between 1 and 12 then
      raise exception 'Quote the requested roster.' using errcode='22023';
    end if;
    select count(*) into rows_expected from group_ops.guests where event_id=e.id and requested;
    select count(distinct g1.id),sum(x.labor),sum(x.materials),sum(x.duration+x.buffer)
      into rows_matched,labor,materials,length_minutes
    from jsonb_to_recordset(proposed) as x(guest uuid,labor integer,materials integer,duration integer,buffer integer)
    join group_ops.guests g1 on g1.id=x.guest and g1.event_id=e.id and g1.requested
    where x.duration between 5 and 720 and x.buffer between 0 and 180 and x.labor between 0 and 9999999 and x.materials between 0 and 9999999;
    if rows_expected<>jsonb_array_length(proposed) or rows_matched<>rows_expected or length_minutes not between 5 and 1440 then
      raise exception 'Quote each requested guest once and keep the event within 24 hours.' using errcode='22023';
    end if;
    select (x.value->>'buffer')::integer into last_buffer
      from jsonb_array_elements(proposed) with ordinality x order by x.ordinality desc limit 1;
    span:=tstzrange(start_time,start_time+make_interval(mins=>length_minutes),'[)');
    if e.ready_by is not null and upper(span)-make_interval(mins=>last_buffer)>e.ready_by then
      raise exception 'This schedule finishes after the organizer’s ready-by time.' using errcode='22023';
    end if;
    if not booking_engine.open_ranges(b.id,e.timezone,lower(span),upper(span)) @> span then
      raise exception 'This event including buffers does not fit business hours.' using errcode='23P01';
    end if;
    update group_ops.reservations set status='released' where business_id=b.id and status='held' and expires_at<=clock_timestamp();
    perform group_ops.clear_offer(e.id);
    deadline:=least(start_time,q.starts_at,clock_timestamp()+make_interval(mins=>coalesce(
      (select hold_minutes from public.booking_settings where business_id=b.id),15)));
    insert into group_ops.quotes(event_id,version,request_revision,starts_at,ends_at,occupied_until,ready_by,
      location_hint,terms,labor_cents,materials_cents,expires_at)
      values(e.id,(select coalesce(max(version),0)+1 from group_ops.quotes where event_id=e.id),e.revision,start_time,
      upper(span)-make_interval(mins=>last_buffer),upper(span),e.ready_by,e.location_hint,
      group_ops.text_input(data->>'terms',1000,true),labor,materials,deadline) returning id into quote_ref;
    insert into group_ops.quote_items(event_id,quote_id,guest_id,guest_name,service_name,position,starts_at,ends_at,
      duration_minutes,buffer_minutes,labor_cents,materials_cents,prep)
      select e.id,quote_ref,g1.id,g1.name,g1.requested_service->>'name',x.position,start_time+make_interval(mins=>x.offset_minutes),
        start_time+make_interval(mins=>x.offset_minutes+x.duration),x.duration,x.buffer,x.labor,x.materials,
        group_ops.text_input(x.prep,1000)
      from (
        select (j.value->>'guest')::uuid as guest,j.ordinality::integer as position,(j.value->>'duration')::integer as duration,
          (j.value->>'buffer')::integer as buffer,(j.value->>'labor')::integer as labor,(j.value->>'materials')::integer as materials,
          j.value->>'prep' as prep,
          coalesce(sum((j.value->>'duration')::integer+(j.value->>'buffer')::integer) over
            (order by j.ordinality rows between unbounded preceding and 1 preceding),0)::integer as offset_minutes
        from jsonb_array_elements(proposed) with ordinality j
      ) x join group_ops.guests g1 on g1.id=x.guest
      where g1.event_id=e.id and g1.requested;
    insert into group_ops.reservations(business_id,event_id,quote_id,occupied,status,expires_at)
      values(b.id,e.id,quote_ref,span,'held',deadline);
    update group_ops.events set offered_quote=quote_ref where id=e.id;
  elsif command='accept' and member_role='organizer' then
    quote_ref:=(data->>'quote')::uuid;
    if e.offered_quote is distinct from quote_ref or b.status='suspended' or (e.accepted_quote is not null and cutoff<=clock_timestamp())
      or not exists(select from group_ops.reservations h join group_ops.quotes offered on offered.id=h.quote_id
        where h.event_id=e.id and h.quote_id=quote_ref and h.status='held' and h.expires_at>clock_timestamp()
        and offered.request_revision=e.revision) then
      raise exception 'This quote is no longer available.' using errcode='22023';
    end if;
    update group_ops.reservations set status='released' where event_id=e.id and status='confirmed';
    update group_ops.reservations set status='confirmed',expires_at=null where quote_id=quote_ref;
    update group_ops.events set offered_quote=null,accepted_quote=quote_ref,status='confirmed' where id=e.id;
  elsif command='reject_offer' and member_role='organizer' then
    quote_ref:=(data->>'quote')::uuid;
    if e.offered_quote is null or e.offered_quote is distinct from quote_ref then
      raise exception 'This quote is no longer available.' using errcode='22023';
    end if;
    perform group_ops.clear_offer(e.id);
  elsif command='decline' and member_role='stylist' and e.accepted_quote is null then
    perform group_ops.clear_offer(e.id);
    update group_ops.events set status='declined' where id=e.id;
  elsif command='decline_changes' and member_role='stylist' and e.status='confirmed'
    and cutoff>clock_timestamp() and e.revision>q.request_revision and e.declined_revision is distinct from e.revision then
    perform group_ops.clear_offer(e.id);
    update group_ops.events set declined_revision=revision where id=e.id;
  elsif command='cancel' and member_role in ('organizer','stylist') and cutoff>clock_timestamp() then
    perform group_ops.clear_offer(e.id);
    update group_ops.reservations set status='released' where event_id=e.id and status='confirmed';
    update group_ops.events set status='cancelled' where id=e.id;
  elsif command='complete' and member_role='stylist' and e.status='confirmed' and q.ends_at<=clock_timestamp() then
    perform group_ops.clear_offer(e.id);
    update group_ops.events set status='completed',completed_at=clock_timestamp() where id=e.id;
  elsif command in ('guest_cancel','guest_intake') and member_role='guest' and cutoff>clock_timestamp() then
    select * into g from group_ops.guests where event_id=e.id and guest_user=actor;
    if not g.requested then raise exception 'Your place is inactive.' using errcode='22023'; end if;
    guest_ref:=g.id;
    if command='guest_cancel' then
      update group_ops.guests set requested=false,cancellation_requested_at=clock_timestamp() where id=g.id;
      perform group_ops.clear_offer(e.id);
      update group_ops.events set revision=revision+1 where id=e.id;
    else
      update group_ops.guests set private_intake=group_ops.text_input(data->>'body',1000) where id=g.id;
    end if;
  elsif command in ('invite','revoke_invite') and member_role='organizer' and cutoff>clock_timestamp() then
    guest_ref:=(data->>'guest')::uuid;
    select * into g from group_ops.guests where id=guest_ref and event_id=e.id and requested;
    if g.id is null or g.guest_user is not null then raise exception 'This place is unavailable for invitations.' using errcode='22023'; end if;
    if command='invite' then
      email:=lower(group_ops.text_input(data->>'email',254,true));
      if email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then raise exception 'Enter a valid guest email.' using errcode='22023'; end if;
      token:=encode(extensions.gen_random_bytes(32),'hex');
      insert into group_ops.guest_links values(g.id,extensions.digest(token,'sha256'),email,
        least(clock_timestamp()+interval '48 hours',cutoff),null,null)
        on conflict(guest_id) do update set token_hash=excluded.token_hash,intended_email=excluded.intended_email,
          expires_at=excluded.expires_at,redeemed_at=null,revoked_at=null;
    else
      update group_ops.guest_links set revoked_at=clock_timestamp() where guest_id=g.id and redeemed_at is null;
    end if;
  else
    raise exception 'This group action is unavailable.' using errcode='42501';
  end if;
  insert into group_ops.actions(operation_id,actor_id,event_id,command,quote_id,guest_id)
    values(operation,actor,e.id,command,quote_ref,guest_ref);
  return jsonb_build_object('id',e.id,'quote',quote_ref,'token',token);
end;
$$;

create function group_ops.quote_view(wanted uuid, only_guest uuid default null) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',q.id,'version',q.version,'start',q.starts_at,'end',q.ends_at,
    'occupiedUntil',q.occupied_until,'readyBy',q.ready_by,'expiresAt',q.expires_at,
    'location',q.location_hint,'terms',q.terms,'labor',q.labor_cents,'materials',q.materials_cents,
    'protection',q.protection_cents,'total',q.total_cents,'acquisition',q.acquisition_cents,
    'items',(select coalesce(jsonb_agg(jsonb_build_object('id',i.guest_id,'name',i.guest_name,'service',i.service_name,
      'start',i.starts_at,'end',i.ends_at,'duration',i.duration_minutes,'buffer',i.buffer_minutes,
      'labor',i.labor_cents,'materials',i.materials_cents,'prep',i.prep) order by i.position),'[]'::jsonb)
      from group_ops.quote_items i where i.quote_id=q.id and (only_guest is null or i.guest_id=only_guest)))
    - case when only_guest is null then array[]::text[]
      else array['labor','materials','protection','total','acquisition','occupiedUntil','expiresAt'] end
  from group_ops.quotes q where q.id=wanted;
$$;

create function group_ops.services(wanted uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'labor',s.labor_cents,
    'materials',s.materials_cents,'duration',s.duration_minutes,'buffer',s.buffer_minutes) order by s.name,s.id),'[]'::jsonb)
    from public.services s where s.business_id=wanted and s.active;
$$;

create function group_ops.read(scope text, target text, private_link boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; b public.businesses; member_role text;
  g group_ops.guests; active_offer uuid; date_now text;
begin
  if scope='menu' then
    b:=booking_engine.booking_business(target,private_link);
    if b.id is null then return null; end if;
    return jsonb_build_object('name',b.name,'timezone',b.timezone,'services',group_ops.services(b.id));
  elsif scope='list' or scope='professional' then
    return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select e1.id,e1.title,b1.name as business,e1.timezone,e1.status,
        coalesce(q1.starts_at,e1.proposed_start) as start,e1.created_at
      from group_ops.events e1 join public.businesses b1 on b1.id=e1.business_id
      left join group_ops.quotes q1 on q1.id=e1.accepted_quote
      where (scope='professional' and b1.owner_id=actor) or
        (scope='list' and (e1.organizer_id=actor or exists(select from group_ops.guests gg where gg.event_id=e1.id and gg.guest_user=actor)))
      order by e1.created_at desc limit 60
    ) x),'[]'::jsonb);
  elsif scope<>'event' then
    raise exception 'Unknown group view.' using errcode='22023';
  end if;

  select * into e from group_ops.events where id=target::uuid;
  if e.id is null then return null; end if;
  member_role:=group_ops.role_for(e,actor);
  if member_role is null then return null; end if;
  select * into b from public.businesses where id=e.business_id;
  select quote_id into active_offer from group_ops.reservations where quote_id=e.offered_quote
    and status='held' and expires_at>now();
  if member_role='guest' then
    select * into g from group_ops.guests where event_id=e.id and guest_user=actor;
    return jsonb_build_object('id',e.id,'title',e.title,'business',b.name,'role',member_role,'status',e.status,
      'timezone',e.timezone,'guest',jsonb_build_object('id',g.id,'name',g.name,'intake',g.private_intake,
        'requested',g.requested,'service',g.requested_service,'cancelRequested',g.cancellation_requested_at is not null,
        'cancelConfirmed',g.cancellation_requested_at is not null and e.accepted_quote is not null and not exists(
          select from group_ops.quote_items i where i.quote_id=e.accepted_quote and i.guest_id=g.id)),
      'accepted',group_ops.quote_view(e.accepted_quote,g.id),
      'canChange',e.status in ('requested','confirmed') and g.requested and now()<coalesce(
        (select starts_at from group_ops.quotes where id=e.accepted_quote),e.proposed_start));
  end if;

  date_now:=to_char(e.proposed_start at time zone e.timezone,'YYYY-MM-DD"T"HH24:MI');
  return jsonb_build_object('id',e.id,'title',e.title,'business',b.name,'role',member_role,'status',e.status,
    'timezone',e.timezone,'occasion',e.occasion,'revision',e.revision,'location',e.location_hint,
    'start',date_now,'startOccurrence',case when group_ops.wall_time(date_now,e.timezone,'first')=e.proposed_start then 'first' else 'second' end,
    'ready',to_char(e.ready_by at time zone e.timezone,'YYYY-MM-DD"T"HH24:MI'),
    'readyOccurrence',case when e.ready_by is null or group_ops.wall_time(to_char(e.ready_by at time zone e.timezone,'YYYY-MM-DD"T"HH24:MI'),e.timezone,'first')=e.ready_by then 'first' else 'second' end,
    'holdsExpired',e.offered_quote is not null and active_offer is null,
    'canCancel',e.status in ('requested','confirmed') and now()<coalesce(
      (select starts_at from group_ops.quotes where id=e.accepted_quote),e.proposed_start),
    'changesDeclined',coalesce(e.declined_revision=e.revision,false),
    'hasRevision',e.accepted_quote is not null and e.revision>(select request_revision from group_ops.quotes where id=e.accepted_quote),
    'canChange',e.status in ('requested','confirmed') and (e.accepted_quote is null or now()<(
      select starts_at from group_ops.quotes where id=e.accepted_quote)),
    'accepted',group_ops.quote_view(e.accepted_quote),'offered',group_ops.quote_view(active_offer),
    'services',group_ops.services(e.business_id),
    'guests',coalesce((select jsonb_agg(jsonb_build_object('id',g1.id,'name',g1.name,'service',g1.service_id,
      'requested',g1.requested,'serviceSnapshot',g1.requested_service,'cancelRequested',g1.cancellation_requested_at is not null,
      'cancelConfirmed',g1.cancellation_requested_at is not null and e.accepted_quote is not null and not exists(
        select from group_ops.quote_items i where i.quote_id=e.accepted_quote and i.guest_id=g1.id),
      'intake',g1.organizer_intake,'privateIntake',case when member_role='stylist' then g1.private_intake else null end,
      'linked',g1.guest_user is not null,'invited',exists(select from group_ops.guest_links gl where gl.guest_id=g1.id
        and gl.revoked_at is null and gl.redeemed_at is null and gl.expires_at>now()))
      order by g1.position,g1.id) from group_ops.guests g1 where g1.event_id=e.id
      and (g1.requested or g1.cancellation_requested_at is not null or exists(select from group_ops.quote_items qi
      where qi.quote_id=e.accepted_quote and qi.guest_id=g1.id))),'[]'::jsonb),
    'history',coalesce((select jsonb_agg(to_jsonb(q1)) from (
      select q2.id,q2.version,q2.created_at as at,q2.total_cents as total,
        exists(select from group_ops.actions a where a.event_id=e.id and a.quote_id=q2.id and a.command='accept') as accepted,
        group_ops.quote_view(q2.id) as agreement
      from group_ops.quotes q2 where q2.event_id=e.id order by q2.version desc limit 20
    ) q1),'[]'::jsonb),
    'activity',coalesce((select jsonb_agg(to_jsonb(a1)) from (
      select a.command,a.created_at as at from group_ops.actions a where a.event_id=e.id order by a.created_at desc limit 50
    ) a1),'[]'::jsonb));
end;
$$;

create or replace function stripe_sandbox.first_acquisition(wanted uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.booking_requests r
    join stripe_sandbox.evidence e on e.booking_id=r.id and not e.earlier_or_direct_relationship and not e.disputed
    join public.booking_events completed on completed.request_id=r.id and completed.kind='completed'
    where r.id=wanted and r.status='completed' and not exists (
      select from public.booking_requests prior
      join public.booking_events event on event.request_id=prior.id and event.kind='completed'
      where prior.business_id=r.business_id and prior.customer_id=r.customer_id and prior.id<>r.id
        and (event.created_at,event.id)<(completed.created_at,completed.id)
    ) and not exists (
      select from group_ops.events prior where prior.business_id=r.business_id and prior.status='completed'
        and prior.completed_at<=completed.created_at and (prior.organizer_id=r.customer_id or exists (
          select from group_ops.quote_items item join group_ops.guests g on g.id=item.guest_id
          where item.quote_id=prior.accepted_quote and g.guest_user=r.customer_id and g.cancellation_requested_at is null))
    )
  );
$$;

revoke execute on all functions in schema group_ops from public,anon,authenticated,service_role;
grant execute on function group_ops.read(text,text,boolean),group_ops.write(text,jsonb) to authenticated;
create function public.group_read(scope text,target text default null,private_link boolean default false) returns jsonb
language sql set search_path='' as $$ select group_ops.read(scope,target,private_link) $$;
create function public.group_write(command text,payload jsonb) returns jsonb
language sql set search_path='' as $$ select group_ops.write(command,payload) $$;
revoke execute on function public.group_read(text,text,boolean),public.group_write(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.group_read(text,text,boolean),public.group_write(text,jsonb) to authenticated;
