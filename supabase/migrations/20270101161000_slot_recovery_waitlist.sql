alter table booking_engine.v1_recovery_preferences
  add column options uuid[] not null default '{}',
  add column date_from date,
  add column date_to date,
  add column minute_from integer not null default 0,
  add column minute_to integer not null default 1440,
  add column notify boolean not null default true,
  add constraint recovery_date_range check ((date_from is null and date_to is null) or
    (date_from is not null and date_to is not null and isfinite(date_from) and isfinite(date_to)
      and date_to between date_from and date_from+90)),
  add constraint recovery_time_range check (minute_from>=0 and minute_to<=1440 and minute_from<minute_to);

create table booking_engine.recovery_settings (
  business_id uuid primary key references public.businesses,
  enabled boolean not null
);
create table booking_engine.released_openings (
  reservation_id uuid primary key references public.booking_reservations,
  booking_id uuid not null references public.booking_requests,
  business_id uuid not null references public.businesses,
  service_id uuid not null references public.services,
  occupied tstzrange not null,
  released_at timestamptz not null default clock_timestamp(),
  matched_count integer not null default 0,
  replacement_booking uuid unique references public.booking_requests,
  replacement_quote uuid references public.booking_quotes
);
create index released_openings_studio on booking_engine.released_openings(business_id,released_at desc);
create index released_openings_unclaimed on booking_engine.released_openings(business_id,service_id,lower(occupied))
  where replacement_booking is null;
alter table booking_engine.recovery_settings enable row level security;
alter table booking_engine.released_openings enable row level security;
revoke all on booking_engine.recovery_settings,booking_engine.released_openings from public,anon,authenticated,service_role;
alter table booking_engine.v1_recovery_offers add column opening_id uuid references booking_engine.released_openings;
alter table booking_engine.v1_recovery_offers drop constraint v1_recovery_offers_service_id_recipient_starts_at_key;
create unique index recovery_offer_once on booking_engine.v1_recovery_offers(opening_id,recipient)
  where opening_id is not null;

create function booking_engine.capture_released_opening() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into booking_engine.released_openings(reservation_id,booking_id,business_id,service_id,occupied)
    select old.id,r.id,r.business_id,r.service_id,old.occupied from public.booking_requests r
    where r.id=old.request_id and r.service_id is not null and booking_engine.v1_pilot(r.business_id)
    on conflict do nothing;
  return new;
end $$;
create trigger capture_released_opening after update of status on public.booking_reservations
for each row when (old.status='confirmed' and new.status='released')
execute function booking_engine.capture_released_opening();

create function booking_engine.waitlist_occupied(service public.services, extras uuid[], starts timestamptz)
returns tstzrange language plpgsql stable set search_path='' as $$
declare extra_minutes integer;
begin
  select minutes into extra_minutes from booking_engine.priced_options(service,extras);
  return tstzrange(starts,starts+make_interval(mins=>service.duration_minutes+service.buffer_minutes+extra_minutes),'[)');
exception when invalid_parameter_value then
  return null;
end $$;

create function booking_engine.match_opening(opening booking_engine.released_openings,
  preference booking_engine.v1_recovery_preferences)
returns tstzrange language plpgsql volatile set search_path='' as $$
declare service public.services; studio public.businesses; available tstzrange;
  local_start timestamp; starts timestamptz:=lower(opening.occupied); policy jsonb;
begin
  if opening.replacement_booking is not null or preference.service_id is distinct from opening.service_id
    or preference.notify is distinct from true
    or not exists(select from booking_engine.recovery_settings where business_id=opening.business_id and enabled)
    or exists(select from favored_legal.deletion_requests d where d.account_id=preference.account_id
      and d.status in ('open','review')) then return null; end if;
  select * into studio from public.businesses where id=opening.business_id;
  select * into service from public.services where id=opening.service_id and business_id=studio.id and active;
  if not found then return null; end if;
  local_start:=starts at time zone studio.timezone;
  if preference.date_from is not null and local_start::date not between preference.date_from and preference.date_to then return null; end if;
  if (extract(hour from local_start)*60+extract(minute from local_start))
    not between preference.minute_from and preference.minute_to-1 then return null; end if;
  policy:=booking_engine.effective_stylist_policy(studio.id,service.id);
  if starts<=clock_timestamp()+make_interval(hours=>coalesce((policy->>'dropoff_hours')::integer,0)) then return null; end if;
  available:=booking_engine.waitlist_occupied(service,preference.options,starts);
  if available is null or not (opening.occupied @> available)
    or not booking_engine.v1_recovery_allowed(studio.id,service.id,preference.account_id,starts,available)
    then return null; end if;
  return available;
end $$;

create or replace function booking_engine.v1_offer_recovery() returns trigger
language plpgsql security definer set search_path='' as $$
declare request public.booking_requests; studio public.businesses; service public.services;
  opening booking_engine.released_openings; candidate record; notice uuid; matching integer:=0;
begin
  if new.kind not in ('cancelled','rescheduled') then return new; end if;
  select * into request from public.booking_requests where id=new.request_id;
  -- Look up the exact released confirmation, never a quote's expired hold.
  select o.* into opening from booking_engine.released_openings o
    join public.booking_reservations r on r.id=o.reservation_id
    join public.booking_events e on e.quote_id=r.quote_id and e.request_id=o.booking_id
    where o.booking_id=new.request_id and e.kind in ('accepted','rescheduled') and e.id<>new.id
    order by o.released_at desc limit 1;
  if opening.reservation_id is null or lower(opening.occupied)<=clock_timestamp() then return new; end if;
  select * into studio from public.businesses where id=opening.business_id;
  select * into service from public.services where id=opening.service_id;
  for candidate in
    select p.*, booking_engine.match_opening(opening,p) as available
    from booking_engine.v1_recovery_preferences p
    where p.service_id=opening.service_id and p.account_id<>request.customer_id
    order by p.opted_in_at,p.account_id
  loop
    if candidate.available is null then continue; end if;
    matching:=matching+1;
    if matching>3 then continue; end if;
    notice:=platform_ops.enqueue_notification(candidate.account_id,'email','modification',
      'v1:recovery-opening:'||opening.reservation_id||':'||candidate.account_id,
      jsonb_build_object('purpose','slot_recovery','opening_id',opening.reservation_id,'slug',studio.slug,'professional_name',studio.professional_name,
        'service_name',service.name,'service_id',service.id,'starts_at',lower(opening.occupied),'timezone',studio.timezone,
        'local_date',(lower(opening.occupied) at time zone studio.timezone)::date,'options',candidate.options));
    if notice is not null then
      insert into booking_engine.v1_recovery_offers(notification_id,source_event,service_id,business_id,recipient,starts_at,occupied,opening_id)
        values(notice,new.id,service.id,studio.id,candidate.account_id,lower(opening.occupied),candidate.available,opening.reservation_id)
        on conflict do nothing;
    end if;
  end loop;
  update booking_engine.released_openings set matched_count=matching where reservation_id=opening.reservation_id;
  return new;
end $$;

create or replace function platform_ops.v1_recovery_send_allowed(wanted uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare offer booking_engine.v1_recovery_offers; opening booking_engine.released_openings;
  preference booking_engine.v1_recovery_preferences; allowed boolean:=false;
begin
  select * into offer from booking_engine.v1_recovery_offers where notification_id=wanted;
  if offer.opening_id is not null then
    select * into opening from booking_engine.released_openings where reservation_id=offer.opening_id;
    select * into preference from booking_engine.v1_recovery_preferences
      where service_id=offer.service_id and account_id=offer.recipient;
    allowed:=coalesce(booking_engine.match_opening(opening,preference)=offer.occupied,false)
      and exists(select from platform_ops.notification_outbox n where n.id=wanted
        and n.payload->'options'=to_jsonb(preference.options));
  end if;
  if not allowed then
    update platform_ops.notification_outbox set status='opted_out',last_error='Slot recovery no longer eligible',updated_at=clock_timestamp()
      where id=wanted and status='sending';
  end if;
  return allowed;
end $$;

create function booking_engine.attribute_recovery() returns trigger
language plpgsql security definer set search_path='' as $$
declare replacement public.booking_reservations; source uuid;
begin
  if new.kind<>'accepted' then return new; end if;
  select * into replacement from public.booking_reservations where quote_id=new.quote_id and status='confirmed';
  if not found then return new; end if;
  select o.reservation_id into source from booking_engine.released_openings o
    join public.booking_requests incoming on incoming.id=new.request_id
    join public.booking_requests original on original.id=o.booking_id
    where o.business_id=replacement.business_id and o.service_id=incoming.service_id
      and o.replacement_booking is null and original.customer_id<>incoming.customer_id
      and lower(o.occupied)=lower(replacement.occupied) and o.occupied @> replacement.occupied
      and o.released_at<=clock_timestamp()
    order by o.released_at desc limit 1 for update of o;
  if source is not null then
    update booking_engine.released_openings set replacement_booking=new.request_id,replacement_quote=new.quote_id
      where reservation_id=source;
  end if;
  return new;
end $$;
create trigger attribute_recovery after insert on public.booking_events
for each row execute function booking_engine.attribute_recovery();

create function public.favored_waitlist_update(wanted_service uuid, command text, extras uuid[] default '{}',
  from_date date default null, to_date date default null, from_minute integer default 0, to_minute integer default 1440,
  subscribed boolean default true) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); service public.services; studio public.businesses;
begin
  if command='leave' then
    delete from booking_engine.v1_recovery_preferences where account_id=actor and service_id=wanted_service;
    return;
  elsif command in ('pause','resume') then
    if command='resume' then perform booking_engine.v1_require_adult(actor); end if;
    update booking_engine.v1_recovery_preferences set notify=(command='resume')
      where account_id=actor and service_id=wanted_service;
    return;
  elsif command is distinct from 'save' then
    raise exception 'Unknown waitlist action.' using errcode='22023';
  end if;
  perform booking_engine.v1_require_adult(actor);
  select * into service from public.services where id=wanted_service and active;
  select * into studio from public.businesses where id=service.business_id;
  if studio.id is null or studio.owner_id=actor or studio.status<>'published'
    or studio.visibility not in ('public','marketplace_opt_in') or not booking_engine.v1_pilot(studio.id)
    or not booking_engine.v1_service_available(studio.id,wanted_service)
    or exists(select from booking_engine.v1_customer_blocks where business_id=studio.id and customer_id=actor) then
    raise exception 'This waitlist is unavailable.' using errcode='42501';
  end if;
  if from_date is null or to_date is null or from_date<(clock_timestamp() at time zone studio.timezone)::date
    or to_date>(clock_timestamp() at time zone studio.timezone)::date+90 then
    raise exception 'Choose dates within the next 90 days.' using errcode='22023';
  end if;
  perform * from booking_engine.priced_options(service,extras);
  insert into booking_engine.v1_recovery_preferences(account_id,service_id,options,date_from,date_to,minute_from,minute_to,notify)
  values(actor,wanted_service,extras,from_date,to_date,from_minute,to_minute,subscribed)
  on conflict(account_id,service_id) do update set options=excluded.options,date_from=excluded.date_from,
    date_to=excluded.date_to,minute_from=excluded.minute_from,minute_to=excluded.minute_to,notify=excluded.notify;
end $$;

create function public.favored_customer_waitlist() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('service',s.id,'service_name',s.name,'slug',b.slug,
      'professional',b.professional_name,'timezone',b.timezone,'from',p.date_from,'to',p.date_to,
      'start',p.minute_from,'end',p.minute_to,'notify',p.notify,'extras',p.options) order by p.opted_in_at),'[]')
    from booking_engine.v1_recovery_preferences p join public.services s on s.id=p.service_id
    join public.businesses b on b.id=s.business_id where p.account_id=actor);
end $$;

create function public.favored_studio_recovery(studio_id uuid, enabled_now boolean default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  if not exists(select from public.businesses where id=studio_id and owner_id=actor and status<>'suspended') then
    raise exception 'Studio unavailable.' using errcode='42501';
  end if;
  if enabled_now is not null then
    insert into booking_engine.recovery_settings values(studio_id,enabled_now)
      on conflict(business_id) do update set enabled=excluded.enabled;
  end if;
  return jsonb_build_object(
    'enabled',coalesce((select enabled from booking_engine.recovery_settings where business_id=studio_id),false),
    'requests',(select coalesce(jsonb_agg(p),'[]') from (
      select change.id,r.id as booking,r.service_name,original.starts_at as original_start,change.requested_start
      from booking_engine.v1_reschedules change join public.booking_requests r on r.id=change.booking_id
      join public.bookings original on original.id=r.id and original.active_quote_id=change.original_quote
      where r.business_id=studio_id and r.status='confirmed' and change.state='pending'
        and original.starts_at>clock_timestamp() and change.requested_start>clock_timestamp()
      order by change.submitted_at limit 50
    ) p),
    'preferences',(select coalesce(jsonb_agg(p),'[]') from (
      select s.name as service,p.date_from,p.date_to,p.minute_from,p.minute_to,p.notify,p.opted_in_at,
        (extract(epoch from (upper(fit.occupied)-lower(fit.occupied)))/60)::integer-s.buffer_minutes as duration
      from booking_engine.v1_recovery_preferences p join public.services s on s.id=p.service_id
      left join lateral (select booking_engine.waitlist_occupied(s,p.options,statement_timestamp()) as occupied) fit on true
      where s.business_id=studio_id order by p.opted_in_at limit 50
    ) p),
    'openings',(select coalesce(jsonb_agg(o),'[]') from (
      select opening.reservation_id,opening.booking_id,opening.replacement_booking,lower(opening.occupied) starts_at,opening.matched_count,
        s.name as service,
        (select count(*) from booking_engine.v1_recovery_offers n where n.opening_id=opening.reservation_id) notices,
        case when r.status in ('confirmed','in_progress','completed') then q.total_cents end as confirmed_value,
        case when r.status='completed' then q.total_cents end as completed_service_value,
        case when opening.replacement_booking is null and s.active
          and booking_engine.v1_service_available(studio_id,s.id,lower(opening.occupied))
          and booking_engine.is_bookable(studio_id,b.timezone,lower(opening.occupied))
          and booking_engine.open_ranges(studio_id,b.timezone,lower(opening.occupied),upper(opening.occupied)) @> opening.occupied
          and booking_engine.fits(studio_id,opening.occupied,null)
          then s.labor_cents+s.materials_cents end as potential_value,
        (select coalesce(sum(greatest(ch.gross-snap.protection,0)),0) from stripe_sandbox.charges ch
          join stripe_sandbox.checkouts ck on ck.id=ch.checkout_id join stripe_sandbox.snapshots snap on snap.id=ck.snapshot_id
          where ch.booking_id=r.id and ch.phase='deposit' and ch.disposition='accepted') as collected_deposit
      from booking_engine.released_openings opening join public.services s on opening.service_id=s.id
      join public.businesses b on b.id=opening.business_id
      left join public.booking_requests r on r.id=opening.replacement_booking
      left join public.booking_quotes q on q.id=opening.replacement_quote
      where opening.business_id=studio_id order by opening.released_at desc limit 50
    ) o)
  );
end $$;

revoke all on function booking_engine.capture_released_opening(),
  booking_engine.waitlist_occupied(public.services,uuid[],timestamptz),
  booking_engine.match_opening(booking_engine.released_openings,booking_engine.v1_recovery_preferences),
  booking_engine.attribute_recovery(),
  public.favored_waitlist_update(uuid,text,uuid[],date,date,integer,integer,boolean),
  public.favored_customer_waitlist(),public.favored_studio_recovery(uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.favored_waitlist_update(uuid,text,uuid[],date,date,integer,integer,boolean),
  public.favored_customer_waitlist(),public.favored_studio_recovery(uuid,boolean) to authenticated;


create function public.favored_opening_available(wanted uuid, service uuid, starts timestamptz, extras uuid[])
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); opening booking_engine.released_openings; preference booking_engine.v1_recovery_preferences;
begin
  select * into opening from booking_engine.released_openings
    where reservation_id=wanted and service_id=service and lower(occupied)=starts;
  select * into preference from booking_engine.v1_recovery_preferences where account_id=actor and service_id=service;
  return opening.reservation_id is not null and preference.options @> extras and extras @> preference.options
    and booking_engine.match_opening(opening,preference) is not null
    and exists(select from booking_engine.v1_recovery_offers where opening_id=wanted and recipient=actor);
end $$;
revoke all on function public.favored_opening_available(uuid,uuid,timestamptz,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.favored_opening_available(uuid,uuid,timestamptz,uuid[]) to authenticated;

notify pgrst, 'reload schema';
