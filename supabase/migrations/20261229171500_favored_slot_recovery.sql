-- Controlled same-professional outreach uses the existing outbox.
create table booking_engine.v1_recovery_preferences (
  account_id uuid not null,
  service_id uuid not null references public.services on delete cascade,
  opted_in_at timestamptz not null default clock_timestamp(),
  primary key(account_id,service_id)
);
alter table booking_engine.v1_recovery_preferences enable row level security;
revoke all on booking_engine.v1_recovery_preferences from public,anon,authenticated,service_role;

create table booking_engine.v1_recovery_offers (
  notification_id uuid primary key references platform_ops.notification_outbox,
  source_event uuid not null references public.booking_events,
  service_id uuid not null references public.services,
  business_id uuid not null references public.businesses,
  recipient uuid not null,
  starts_at timestamptz not null,
  occupied tstzrange not null,
  offered_at timestamptz not null default clock_timestamp(),
  unique(service_id,recipient,starts_at)
);
alter table booking_engine.v1_recovery_offers enable row level security;
revoke all on booking_engine.v1_recovery_offers from public,anon,authenticated,service_role;
create index v1_recovery_frequency on booking_engine.v1_recovery_offers(recipient,offered_at desc);

create function public.favored_v1_recovery_preference(wanted uuid, enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); svc uuid;
begin
  select service_id into svc from public.booking_requests where id=wanted and customer_id=actor;
  if svc is null or enabled is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  if enabled then
    perform booking_engine.v1_require_adult(actor);
    insert into booking_engine.v1_recovery_preferences(account_id,service_id) values(actor,svc) on conflict do nothing;
  else
    delete from booking_engine.v1_recovery_preferences where account_id=actor and service_id=svc;
  end if;
end $$;
revoke all on function public.favored_v1_recovery_preference(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_recovery_preference(uuid,boolean) to authenticated;

create function booking_engine.v1_recovery_allowed(studio uuid, service uuid, recipient uuid, starts timestamptz, occupied tstzrange)
returns boolean language sql volatile set search_path='' as $$
  select exists (select from public.businesses b join public.services s on s.business_id=b.id
    where b.id=studio and s.id=service and b.status='published' and b.visibility in ('public','marketplace_opt_in')
      and s.active and b.owner_id<>recipient
      and booking_engine.v1_service_available(studio,service,starts)
      and booking_engine.is_bookable(studio,b.timezone,starts)
      and booking_engine.open_ranges(studio,b.timezone,lower(occupied),upper(occupied)) @> occupied
      and booking_engine.fits(studio,occupied,null))
    and exists(select from booking_engine.v1_recovery_preferences p where p.account_id=recipient and p.service_id=service)
    and not exists(select from booking_engine.v1_customer_blocks b where b.business_id=studio and b.customer_id=recipient)
    and not exists(select from booking_engine.v1_request_only x where x.account_id=recipient)
    and not exists(select from public.booking_requests r join public.bookings b on b.id=r.id
      where r.customer_id=recipient and r.status in ('confirmed','in_progress')
        and tstzrange(b.starts_at,b.ends_at,'[)')&&occupied);
$$;
revoke all on function booking_engine.v1_recovery_allowed(uuid,uuid,uuid,timestamptz,tstzrange) from public,anon,authenticated,service_role;

create function booking_engine.v1_offer_recovery() returns trigger
language plpgsql security definer set search_path='' as $$
declare r public.booking_requests; replaced public.booking_quotes; person uuid; issue uuid; open_time tstzrange;
  prep integer; service public.services;
begin
  if new.kind not in ('cancelled','rescheduled') then return new; end if;
  select * into r from public.booking_requests where id=new.request_id;
  if not booking_engine.v1_pilot(r.business_id) then return new; end if;
  select q.* into replaced from public.booking_quotes q join public.booking_reservations x on x.quote_id=q.id
    join booking_engine.v1_terms t on t.quote_id=q.id
    where q.request_id=new.request_id and x.status='released' order by q.version desc limit 1;
  if replaced.id is null then return new; end if;
  select * into service from public.services where id=r.service_id;
  if service.id is null or service.duration_minutes+service.buffer_minutes>replaced.duration_minutes+replaced.buffer_minutes then return new; end if;
  select coalesce((policy->>'dropoff_hours')::integer,0) into prep from booking_engine.v1_terms where quote_id=replaced.id;
  if replaced.starts_at<=clock_timestamp()+make_interval(hours=>coalesce(prep,0)) then return new; end if;
  open_time:=tstzrange(replaced.starts_at,replaced.starts_at+make_interval(mins=>service.duration_minutes+service.buffer_minutes),'[)');
  for person in
    select p.account_id from booking_engine.v1_recovery_preferences p where p.service_id=r.service_id and p.account_id<>r.customer_id
      and not exists(select from booking_engine.v1_recovery_offers o where o.recipient=p.account_id
        and (o.offered_at>=clock_timestamp()-interval '24 hours' or (o.service_id=r.service_id and o.starts_at=replaced.starts_at)))
      and booking_engine.v1_recovery_allowed(r.business_id,r.service_id,p.account_id,replaced.starts_at,open_time)
      order by p.opted_in_at,p.account_id limit 3
  loop
    perform pg_advisory_xact_lock(hashtext('v1 recovery:'||person));
    if exists(select from booking_engine.v1_recovery_offers o where o.recipient=person and o.offered_at>=clock_timestamp()-interval '24 hours') then continue; end if;
    issue:=platform_ops.enqueue_notification(person,'email','modification','v1:recovery:'||new.id||':'||person,
      jsonb_build_object('purpose','slot_recovery','headline','An appointment time is available',
        'message','A professional whose available-time alerts you requested has an opening. Check available times in Favored.'));
    if issue is not null then
      insert into booking_engine.v1_recovery_offers values(issue,new.id,r.service_id,r.business_id,person,replaced.starts_at,open_time,clock_timestamp())
      on conflict(service_id,recipient,starts_at) do nothing;
    end if;
  end loop;
  return new;
end $$;
create trigger favored_v1_slot_recovery after insert on public.booking_events
for each row execute function booking_engine.v1_offer_recovery();
revoke all on function booking_engine.v1_offer_recovery() from public,anon,authenticated,service_role;

create function platform_ops.v1_recovery_send_allowed(wanted uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare offer booking_engine.v1_recovery_offers; allowed boolean;
begin
  select * into offer from booking_engine.v1_recovery_offers where notification_id=wanted;
  if offer.notification_id is null then return false; end if;
  allowed:=booking_engine.v1_recovery_allowed(offer.business_id,offer.service_id,offer.recipient,offer.starts_at,offer.occupied);
  if not allowed then
    update platform_ops.notification_outbox set status='opted_out',last_error='Slot recovery no longer eligible',updated_at=clock_timestamp()
      where id=wanted and status='sending';
  end if;
  return allowed;
end $$;
revoke all on function platform_ops.v1_recovery_send_allowed(uuid) from public,anon,authenticated,service_role;
grant execute on function platform_ops.v1_recovery_send_allowed(uuid) to beauty_notification_worker;

-- Trust-case signals pause qualification even when no new payment event arrives.
create function platform_ops.v1_trust_reward_changed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.booking_id is not null and exists(select from booking_engine.v1_completion where booking_id=new.booking_id) then
    perform platform_ops.refresh_welcome_reward(new.booking_id);
  end if;
  return new;
end $$;
create trigger favored_v1_trust_reward after insert or update of status,outcome on trust_ops.cases for each row
execute function platform_ops.v1_trust_reward_changed();
revoke all on function platform_ops.v1_trust_reward_changed() from public,anon,authenticated,service_role;
