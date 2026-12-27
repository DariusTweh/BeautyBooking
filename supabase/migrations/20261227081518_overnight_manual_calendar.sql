create table public.stylist_clients (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  email text check (email is null or char_length(email) between 3 and 254),
  phone text check (phone is null or char_length(phone) between 3 and 40),
  contact_preference text not null default 'none' check (contact_preference in ('none','email','phone','whatsapp')),
  private_notes text not null default '' check (char_length(private_notes) <= 2000),
  created_at timestamptz not null default now(),
  unique (business_id,id)
);
create index stylist_clients_directory on public.stylist_clients(business_id, name, id);
alter table public.stylist_clients enable row level security;
revoke all on public.stylist_clients from public,anon,authenticated,service_role;
grant select on public.stylist_clients to authenticated;
grant insert (business_id,name,email,phone,contact_preference,private_notes),
  update (name,email,phone,contact_preference,private_notes) on public.stylist_clients to authenticated;
create policy own_stylist_clients on public.stylist_clients to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=(select auth.uid())))
  with check (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=(select auth.uid()) and b.status<>'suspended'));

create table public.manual_appointments (
  id uuid primary key,
  business_id uuid not null references public.businesses(id),
  client_id uuid not null,
  service_id uuid references public.services(id) on delete set null,
  service_name text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at>starts_at),
  timezone text not null,
  buffer_minutes integer not null check (buffer_minutes between 0 and 180),
  occupied tstzrange not null check (not isempty(occupied) and lower_inc(occupied) and not upper_inc(occupied)),
  status text not null default 'scheduled' check(status in ('scheduled','cancelled','completed','no_show')),
  price_cents integer not null check (price_cents between 0 and 9999999),
  deposit_cents integer not null default 0 check (deposit_cents between 0 and price_cents),
  external_paid_cents integer not null default 0 check (external_paid_cents between 0 and price_cents),
  created_at timestamptz not null default now(),
  foreign key (business_id,client_id) references public.stylist_clients(business_id,id),
  exclude using gist (business_id with =, occupied with &&) where (status in ('scheduled','completed','no_show'))
);
create index manual_appointments_calendar on public.manual_appointments(business_id,starts_at,id);
create index manual_appointments_client on public.manual_appointments(business_id,client_id,starts_at desc);
alter table public.manual_appointments enable row level security;
revoke all on public.manual_appointments from public,anon,authenticated,service_role;
grant select on public.manual_appointments to authenticated;
create policy own_manual_appointments on public.manual_appointments for select to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=(select auth.uid())));

create or replace function booking_engine.fits(for_business uuid, occupied tstzrange, except_request uuid)
returns boolean language sql volatile security definer set search_path='' as $$
  select not exists (
    select 1 from public.booking_reservations r
    where r.business_id=$1 and r.occupied&&$2 and r.request_id is distinct from $3
      and (r.status='confirmed' or (r.status='held' and r.expires_at>clock_timestamp()))
  ) and not exists (
    select 1 from group_ops.reservations r where r.business_id=$1 and r.occupied&&$2
      and (r.status='confirmed' or (r.status='held' and r.expires_at>clock_timestamp()))
  ) and not exists (
    select 1 from public.manual_appointments a where a.business_id=$1 and a.occupied&&$2 and a.status='scheduled'
  );
$$;

-- Every writer acquires the existing studio row lock before checking conflicts.
create or replace function group_ops.cross_capacity() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='released' then return new; end if;
  perform 1 from public.businesses where id=new.business_id for update;
  if exists(select 1 from public.manual_appointments a where a.business_id=new.business_id
    and a.occupied&&new.occupied and a.status='scheduled') then
    raise exception 'This time overlaps a manual appointment.' using errcode='23P01';
  end if;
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

create function booking_engine.write_manual_appointment(operation text, wanted uuid, details jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid; business public.businesses; current_item public.manual_appointments;
  service public.services; selected_client uuid; starts timestamptz; ends timestamptz; span tstzrange;
  minutes integer; buffered integer; amount integer; deposit integer; external_paid integer;
begin
  uid:=booking_engine.actor();
  select * into business from public.businesses b where b.owner_id=uid and b.status<>'suspended' for update;
  if business.id is null or wanted is null then
    raise exception 'Manual appointment access denied.' using errcode='42501';
  end if;
  select * into current_item from public.manual_appointments a where a.id=wanted and a.business_id=business.id;
  if operation='capture_external' then
    external_paid:=(details->>'external_paid_cents')::integer;
    if current_item.id is null or current_item.status='cancelled' then
      raise exception 'Manual appointment unavailable.' using errcode='42501';
    end if;
    if external_paid is null or external_paid not between 0 and current_item.price_cents then
      raise exception 'External payment cannot exceed the agreed price.' using errcode='22023';
    end if;
    update public.manual_appointments set external_paid_cents=external_paid where id=wanted;
    return wanted;
  end if;
  if operation in ('cancel','complete','no_show') then
    if current_item.id is null or current_item.status<>'scheduled' then
      raise exception 'This appointment is closed or unavailable.' using errcode='42501';
    end if;
    if operation<>'cancel' and current_item.starts_at>clock_timestamp() then
      raise exception 'The appointment has not started.' using errcode='22023';
    end if;
    update public.manual_appointments set status=case operation when 'cancel' then 'cancelled'
      when 'complete' then 'completed' else 'no_show' end where id=wanted;
    return wanted;
  end if;
  if operation='create' then
    if current_item.id is not null then return wanted; end if;
    selected_client:=(details->>'client')::uuid;
    select * into service from public.services where id=(details->>'service')::uuid and business_id=business.id and active;
    if service.id is null or not exists(select 1 from public.stylist_clients where business_id=business.id and id=selected_client) then
      raise exception 'Choose one of your clients and an active service.' using errcode='42501';
    end if;
    minutes:=(details->>'minutes')::integer;
    buffered:=service.buffer_minutes;
    amount:=(details->>'price_cents')::integer;
    deposit:=(details->>'deposit_cents')::integer;
    if minutes is null or minutes not between 5 and 1440 or amount is null or amount not between 0 and 9999999
      or deposit is null or deposit not between 0 and amount then
      raise exception 'Enter valid duration, price and deposit.' using errcode='22023';
    end if;
  elsif operation='reschedule' and current_item.status='scheduled' then
    minutes:=(extract(epoch from current_item.ends_at-current_item.starts_at)/60)::integer;
    buffered:=current_item.buffer_minutes;
  else
    raise exception 'Manual appointment unavailable.' using errcode='42501';
  end if;
  if details->>'timezone' is distinct from business.timezone then
    raise exception 'The studio timezone changed. Reload the calendar.' using errcode='22023';
  end if;
  starts:=group_ops.wall_time(details->>'start',business.timezone,coalesce(details->>'occurrence','first'));
  if not booking_engine.is_bookable(business.id,business.timezone,starts) then
    raise exception 'Choose a future time on a quarter hour within 90 days.' using errcode='22023';
  end if;
  ends:=starts+make_interval(mins=>minutes);
  span:=tstzrange(starts,ends+make_interval(mins=>buffered),'[)');
  if not (booking_engine.open_ranges(business.id,business.timezone,lower(span),upper(span)) @> span) then
    raise exception 'The time falls outside your working hours.' using errcode='22023';
  end if;
  if exists(select 1 from public.booking_reservations r where r.business_id=business.id and r.occupied&&span
       and (r.status='confirmed' or (r.status='held' and r.expires_at>clock_timestamp())))
    or exists(select 1 from group_ops.reservations r where r.business_id=business.id and r.occupied&&span
       and (r.status='confirmed' or (r.status='held' and r.expires_at>clock_timestamp()))) then
    raise exception 'This time overlaps another appointment or active hold.' using errcode='23P01';
  end if;
  if operation='reschedule' then
    update public.manual_appointments set starts_at=starts, ends_at=ends, timezone=business.timezone, occupied=span where id=wanted;
  else
    insert into public.manual_appointments(id,business_id,client_id,service_id,service_name,starts_at,ends_at,timezone,
      buffer_minutes,occupied,price_cents,deposit_cents)
    values(wanted,business.id,selected_client,service.id,service.name,starts,ends,business.timezone,buffered,span,amount,deposit);
  end if;
  return wanted;
end;
$$;

create function public.write_manual_appointment(operation text, wanted uuid, details jsonb)
returns uuid language sql set search_path='' as $$
  select booking_engine.write_manual_appointment(operation,wanted,details);
$$;
revoke execute on function booking_engine.write_manual_appointment(text,uuid,jsonb),
  public.write_manual_appointment(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function booking_engine.write_manual_appointment(text,uuid,jsonb),
  public.write_manual_appointment(text,uuid,jsonb) to authenticated;

notify pgrst, 'reload schema';

-- Link a directory record only from a booking already owned by the stylist.
alter table public.stylist_clients add column booking_customer_id uuid references auth.users(id) on delete set null;
create unique index stylist_clients_linked_customer on public.stylist_clients(business_id,booking_customer_id)
  where booking_customer_id is not null;

create function booking_engine.link_stylist_client(appointment uuid, wanted_client uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=booking_engine.actor(); item public.booking_requests;
begin
  select r.* into item from public.booking_requests r join public.businesses b on b.id=r.business_id
    where r.id=appointment and b.owner_id=uid and b.status<>'suspended';
  if item.id is null then raise exception 'Booking unavailable.' using errcode='42501'; end if;
  update public.stylist_clients set booking_customer_id=item.customer_id
    where id=wanted_client and business_id=item.business_id
      and (booking_customer_id is null or booking_customer_id=item.customer_id);
  if not found then raise exception 'Client unavailable or already linked.' using errcode='42501'; end if;
  return wanted_client;
end;
$$;

create function public.link_stylist_client(appointment uuid, wanted_client uuid)
returns uuid language sql set search_path='' as $$
  select booking_engine.link_stylist_client(appointment,wanted_client);
$$;
revoke execute on function booking_engine.link_stylist_client(uuid,uuid),public.link_stylist_client(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function booking_engine.link_stylist_client(uuid,uuid),public.link_stylist_client(uuid,uuid)
  to authenticated;
notify pgrst, 'reload schema';
