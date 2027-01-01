-- Use the same verified sandbox scope as the accepted appointment terms.
create function booking_engine.smart_scheduling_studio(studio uuid) returns boolean
language sql stable set search_path='' as $$
  select booking_engine.v1_pilot(studio) or exists(
    select from favored_legal.hosted_sandbox_businesses demo
    join public.businesses b on b.id=demo.business_id and b.is_demo
    join stripe_sandbox.merchant_enrollments e on e.business_id=b.id
    join stripe_sandbox.merchant_accounts m on m.business_id=e.business_id and m.account_id=e.account_id
    where b.id=studio
  );
$$;
revoke all on function booking_engine.smart_scheduling_studio(uuid) from public,anon,authenticated,service_role;

create or replace function booking_engine.capture_released_opening() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into booking_engine.released_openings(reservation_id,booking_id,business_id,service_id,occupied)
    select old.id,r.id,r.business_id,r.service_id,old.occupied from public.booking_requests r
    where r.id=old.request_id and r.service_id is not null and booking_engine.smart_scheduling_studio(r.business_id)
    on conflict do nothing;
  return new;
end $$;

create or replace function public.favored_waitlist_update(wanted_service uuid, command text, extras uuid[] default '{}',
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
    or studio.visibility not in ('public','marketplace_opt_in') or not booking_engine.smart_scheduling_studio(studio.id)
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

CREATE OR REPLACE FUNCTION booking_engine.freeze_v1_terms()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.booking_requests; q public.booking_quotes; terms jsonb; notice integer; accepted timestamptz:=clock_timestamp();
begin
  if tg_op='UPDATE' and new.active_quote_id is not distinct from old.active_quote_id then return new; end if;
  select * into r from public.booking_requests where id=new.id;
  if not booking_engine.smart_scheduling_studio(r.business_id) then
    if tg_op<>'UPDATE' then return new; end if;
    if not exists(select from booking_engine.v1_terms where quote_id=old.active_quote_id) then return new; end if;
  end if;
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
end $function$;

create or replace function platform_ops.booking_event_notify() returns trigger
language plpgsql security definer set search_path='' as $$
declare customer uuid; stylist uuid; purpose text;
begin
  purpose:=case new.kind
    when 'accepted' then 'confirmation'
    when 'cancelled' then 'cancellation'
    when 'rescheduled' then 'reschedule'
    when 'reschedule_offered' then 'reschedule'
    when 'reschedule_rejected' then 'reschedule'
    when 'requested' then 'modification'
    when 'quoted' then 'modification'
    when 'completed' then 'modification'
    when 'declined' then 'cancellation'
    when 'no_show' then 'cancellation'
    else null end;
  if purpose is null then return new; end if;
  if new.kind='reschedule_offered' and exists(
    select from public.booking_quotes q join booking_engine.v1_reschedules r on r.id=q.operation_id
    where q.id=new.quote_id and r.booking_id=new.request_id and r.state='pending'
  ) then return new; end if;
  select r.customer_id,b.owner_id into customer,stylist
    from public.booking_requests r join public.businesses b on b.id=r.business_id where r.id=new.request_id;
  perform platform_ops.enqueue_notification(customer,'email',purpose,'booking-event:'||new.id::text||':customer',
    jsonb_build_object('booking_id',new.request_id,'event_id',new.id,'kind',new.kind));
  perform platform_ops.enqueue_notification(stylist,'email',purpose,'booking-event:'||new.id::text||':stylist',
    jsonb_build_object('booking_id',new.request_id,'event_id',new.id,'kind',new.kind,'professional',true));
  return new;
end $$;

notify pgrst, 'reload schema';
