-- Same-professional changes use the accepted duration, buffer, guidance and payment agreement.
create function booking_engine.reschedule_eligible(item public.booking_requests, active uuid, starts timestamptz)
returns boolean language sql volatile set search_path='' as $$
  select coalesce((
    select item.status='confirmed' and b.status<>'suspended' and q.starts_at>clock_timestamp()
      and starts is distinct from q.starts_at
      and booking_engine.is_bookable(b.id,b.timezone,starts)
      and booking_engine.v1_service_available(b.id,item.service_id,starts)
      and starts>clock_timestamp()+make_interval(hours=>coalesce((g.policy->>'dropoff_hours')::integer,0))
      and not exists(select from booking_engine.v1_customer_blocks blocked
        where blocked.business_id=item.business_id and blocked.customer_id=item.customer_id)
    from public.businesses b join public.booking_quotes q on q.id=active and q.request_id=item.id
    left join booking_engine.quote_guidance g on g.quote_id=q.id
    where b.id=item.business_id
  ),false);
$$;

create function booking_engine.reschedule_fits(item public.booking_requests, active uuid, starts timestamptz)
returns boolean language sql volatile set search_path='' as $$
  select coalesce((
    select booking_engine.open_ranges(b.id,b.timezone,starts,upper(slot.occupied)) @> slot.occupied
      and booking_engine.fits(b.id,slot.occupied,item.id)
    from public.businesses b join public.booking_quotes q on q.id=active and q.request_id=item.id
    cross join lateral (select tstzrange(starts,starts+make_interval(mins=>q.duration_minutes+q.buffer_minutes),'[)') occupied) slot
    where b.id=item.business_id
  ),false);
$$;

create function booking_engine.guard_replacement_slot() returns trigger
language plpgsql security definer set search_path='' as $$
declare item public.booking_requests; active uuid; starts timestamptz;
begin
  if tg_table_name='bookings' then
    if new.active_quote_id is not distinct from old.active_quote_id then return new; end if;
    active:=old.active_quote_id;
    starts:=new.starts_at;
    select * into item from public.booking_requests where id=new.id;
  else
    select b.active_quote_id into active from public.bookings b where b.id=new.request_id;
    if active is null then return new; end if;
    starts:=new.starts_at;
    select * into item from public.booking_requests where id=new.request_id;
  end if;
  if not booking_engine.reschedule_eligible(item,active,starts)
    or not booking_engine.reschedule_fits(item,active,starts) then
    raise exception 'This replacement time is no longer available.' using errcode='23P01';
  end if;
  return new;
end $$;
create trigger guard_replacement_offer before insert on public.booking_quotes
for each row execute function booking_engine.guard_replacement_slot();
create trigger guard_replacement_acceptance before update of active_quote_id on public.bookings
for each row execute function booking_engine.guard_replacement_slot();

create function booking_engine.free_reschedule(item public.booking_requests, terms booking_engine.v1_terms)
returns boolean language sql volatile set search_path='' as $$
  select terms.quote_id is not null
    and clock_timestamp()<=booking_engine.v1_deadline(terms.starts_at,terms.accepted_at,
      coalesce((terms.policy->>'reschedule_hours')::integer,terms.cancellation_hours))
    and not exists(select from booking_engine.v1_reschedules r
      where r.booking_id=item.id and r.state='free_confirmed')
    and not exists(select from booking_engine.v1_request_only restriction where restriction.account_id=item.customer_id);
$$;

create function public.favored_reschedule_options(wanted uuid, local_day date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); item public.booking_requests; studio public.businesses;
  quote public.booking_quotes; terms booking_engine.v1_terms; choices jsonb;
begin
  if trust_ops.participant(wanted,actor) is null then
    raise exception 'Appointment unavailable.' using errcode='42501';
  end if;
  select * into item from public.booking_requests where id=wanted;
  select * into studio from public.businesses where id=item.business_id;
  select q.* into quote from public.bookings b join public.booking_quotes q on q.id=b.active_quote_id where b.id=wanted;
  if item.status<>'confirmed' or quote.id is null or quote.starts_at<=clock_timestamp() then return null; end if;
  select * into terms from booking_engine.v1_terms t where t.quote_id=quote.id;
  if item.customer_id=actor and terms.quote_id is null then return null; end if;
  select coalesce(jsonb_agg(slot.starts_at order by slot.starts_at),'[]') into choices
    from booking_engine.slots(studio,local_day,quote.duration_minutes,quote.buffer_minutes,item.id) slot
    where booking_engine.reschedule_eligible(item,quote.id,slot.starts_at);
  return jsonb_build_object('slots',choices,'deadline',booking_engine.v1_deadline(terms.starts_at,terms.accepted_at,
    coalesce((terms.policy->>'reschedule_hours')::integer,terms.cancellation_hours)),
    'free',booking_engine.free_reschedule(item,terms) and not exists(select from public.booking_quotes offer
      where offer.id=item.pending_quote_id and offer.expires_at>clock_timestamp()),'quote',quote.id);
end $$;

create or replace function public.favored_v1_reschedule(wanted uuid, starts timestamptz, operation uuid) returns text
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); r public.booking_requests; b public.bookings; sibling public.booking_quotes;
  t booking_engine.v1_terms; span tstzrange; replacement uuid; hold_until timestamptz;
  next_version integer; professional uuid; previous booking_engine.v1_reschedules;
begin
  r:=booking_engine.lock_request(wanted,actor);
  if r.customer_id<>actor or starts is null or operation is null then
    raise exception 'Choose a future time for your confirmed appointment.' using errcode='42501';
  end if;
  select * into previous from booking_engine.v1_reschedules v where v.id=operation;
  if previous.id is not null then
    if previous.booking_id=wanted and previous.requested_start=starts then return previous.state; end if;
    raise exception 'Use a new rescheduling command.' using errcode='22023';
  end if;
  perform booking_engine.expire(r.business_id);
  select * into r from public.booking_requests where id=wanted;
  select * into b from public.bookings where id=wanted;
  select * into t from booking_engine.v1_terms where quote_id=b.active_quote_id;
  if t.quote_id is null or not booking_engine.reschedule_eligible(r,b.active_quote_id,starts)
    or not booking_engine.reschedule_fits(r,b.active_quote_id,starts) then
    raise exception 'This replacement time is no longer available.' using errcode='23P01';
  end if;
  perform favored_legal.require_acceptance(actor,'individual',wanted);
  select * into previous from booking_engine.v1_reschedules v
    where v.booking_id=wanted and v.original_quote=b.active_quote_id and v.requested_start=starts;
  if previous.id is not null then return previous.state; end if;

  if r.pending_quote_id is not null or not booking_engine.free_reschedule(r,t) then
    insert into booking_engine.v1_reschedules(id,booking_id,original_quote,requested_start,state)
      values(operation,wanted,b.active_quote_id,starts,'pending');
    select owner_id into professional from public.businesses where id=r.business_id;
    perform platform_ops.enqueue_notification(professional,'email','reschedule','v1:reschedule:'||operation,
      jsonb_build_object('booking_id',wanted,'professional',true,
        'message','A customer requested a different time. Their original appointment stays confirmed.'));
    return 'pending';
  end if;

  select * into sibling from public.booking_quotes where id=b.active_quote_id;
  span:=tstzrange(starts,starts+make_interval(mins=>sibling.duration_minutes+sibling.buffer_minutes),'[)');
  select coalesce(max(version),0)+1 into next_version from public.booking_quotes where request_id=wanted;
  hold_until:=least(starts,b.starts_at,clock_timestamp()+interval '15 minutes');
  insert into public.booking_quotes(request_id,operation_id,version,starts_at,timezone,duration_minutes,buffer_minutes,
    labor_cents,materials_cents,currency,cancellation_terms,share_address,expires_at)
  values(wanted,operation,next_version,starts,sibling.timezone,sibling.duration_minutes,sibling.buffer_minutes,
    sibling.labor_cents,sibling.materials_cents,sibling.currency,sibling.cancellation_terms,sibling.share_address,hold_until)
  returning id into replacement;
  insert into booking_engine.quote_addresses(quote_id,exact_address)
    select replacement,exact_address from booking_engine.quote_addresses where quote_id=b.active_quote_id;
  insert into public.booking_reservations(business_id,request_id,quote_id,occupied,status,expires_at)
    values(r.business_id,wanted,replacement,span,'held',hold_until);
  update public.booking_requests set pending_quote_id=replacement where id=wanted;
  if booking_engine.quote_accept(wanted,replacement) is null then
    raise exception 'The replacement slot is no longer available.' using errcode='23P01';
  end if;
  insert into booking_engine.v1_reschedules(id,booking_id,original_quote,requested_start,state)
    values(operation,wanted,b.active_quote_id,starts,'free_confirmed');
  return 'free_confirmed';
end $$;

revoke all on function booking_engine.reschedule_eligible(public.booking_requests,uuid,timestamptz),
  booking_engine.reschedule_fits(public.booking_requests,uuid,timestamptz),
  booking_engine.guard_replacement_slot(),booking_engine.free_reschedule(public.booking_requests,booking_engine.v1_terms),
  public.favored_reschedule_options(uuid,date) from public,anon,authenticated,service_role;
grant execute on function public.favored_reschedule_options(uuid,date) to authenticated;


-- Share the original reservation swap between customer acceptance and professional
-- approval of the exact customer-authorized start.
create function booking_engine.accept_reserved_quote(wanted uuid, version_id uuid, requested_change uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := booking_engine.actor(); item public.booking_requests; quote public.booking_quotes;
  claimed_hold uuid; scheduled_end timestamptz; captured_address text;
begin
  item := booking_engine.lock_request(wanted, uid);
  if requested_change is null then
    if item.customer_id<>uid then raise exception 'Only the customer can accept.' using errcode='42501'; end if;
  elsif not exists(select from booking_engine.v1_reschedules r
    join public.bookings b on b.id=wanted and b.active_quote_id=r.original_quote
    join public.booking_quotes q on q.id=version_id and q.request_id=wanted and q.starts_at=r.requested_start
    join public.businesses studio on studio.id=item.business_id and studio.owner_id=uid
    where r.id=requested_change and r.booking_id=wanted and r.state='pending' and item.status='confirmed') then
    raise exception 'The customer request is no longer current.' using errcode='42501';
  end if;
  if exists (select 1 from public.booking_events where request_id = wanted and quote_id = version_id
    and kind in ('accepted', 'rescheduled')) then return wanted; end if;

  perform booking_engine.expire(item.business_id);
  select * into item from public.booking_requests where id = wanted;
  if item.pending_quote_id is distinct from version_id or item.pending_quote_id is null then return null; end if;
  if exists (select 1 from public.businesses where id = item.business_id and status = 'suspended') then
    raise exception 'This appointment cannot be confirmed.' using errcode = '42501';
  end if;
  select * into quote from public.booking_quotes where id = version_id and request_id = wanted;
  select id into claimed_hold from public.booking_reservations
    where quote_id = version_id and request_id = wanted and status = 'held' and expires_at > clock_timestamp()
    for update;
  if claimed_hold is null then
    perform booking_engine.expire(item.business_id);
    return null;
  end if;

  scheduled_end := quote.starts_at + make_interval(mins => quote.duration_minutes);
  update public.booking_reservations set status = 'released' where request_id = wanted and status = 'confirmed';
  update public.booking_reservations set status = 'confirmed', expires_at = null where id = claimed_hold;
  insert into public.bookings (id, active_quote_id, starts_at, ends_at)
    values (wanted, version_id, quote.starts_at, scheduled_end) on conflict (id) do update
    set active_quote_id = excluded.active_quote_id, starts_at = excluded.starts_at,
      ends_at = excluded.ends_at, updated_at = clock_timestamp();

  select exact_address into captured_address from booking_engine.quote_addresses where quote_id = version_id;
  if captured_address is not null then
    insert into public.booking_addresses values (wanted, captured_address)
      on conflict (booking_id) do update set exact_address = excluded.exact_address;
  else
    delete from public.booking_addresses where booking_id = wanted;
  end if;

  update public.booking_requests set status = 'confirmed', pending_quote_id = null where id = wanted;
  perform booking_engine.event(wanted, uid, version_id,
    case when item.status = 'confirmed' then 'rescheduled' else 'accepted' end, item.status, 'confirmed');
  return wanted;
end;
$$;

create or replace function booking_engine.quote_accept_without_payment_gate(wanted uuid, version_id uuid)
returns uuid language sql security definer set search_path='' as $$
  select booking_engine.accept_reserved_quote(wanted,version_id,null);
$$;

create function public.favored_approve_reschedule(wanted uuid, request_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); item public.booking_requests; change booking_engine.v1_reschedules;
  active public.booking_quotes; replacement uuid;
begin
  item:=booking_engine.lock_request(wanted,actor);
  if trust_ops.participant(wanted,actor) is distinct from 'stylist' then
    raise exception 'Appointment unavailable.' using errcode='42501';
  end if;
  select * into change from booking_engine.v1_reschedules r where r.id=request_id and r.booking_id=wanted;
  if change.state='approved' then return; end if;
  select q.* into active from public.bookings b join public.booking_quotes q on q.id=b.active_quote_id where b.id=wanted;
  if change.state is distinct from 'pending' or item.status<>'confirmed' or change.original_quote is distinct from active.id then
    raise exception 'This request is no longer open.' using errcode='22023';
  end if;
  -- Use the customer's recorded consent to the date and retain the original service terms.
  perform favored_legal.require_acceptance(item.customer_id,'individual',wanted);
  replacement:=booking_engine.quote_offer(wanted,request_id,change.requested_start,
    active.duration_minutes,active.labor_cents,active.materials_cents,active.share_address);
  if replacement is null or booking_engine.accept_reserved_quote(wanted,replacement,request_id) is null then
    raise exception 'The replacement slot is no longer available.' using errcode='23P01';
  end if;
end $$;

create or replace function booking_engine.record_policy_acceptance() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.kind not in ('accepted','rescheduled') or new.quote_id is null then return new; end if;
  insert into booking_engine.policy_acceptances(quote_id,customer_id,service_id,event_id,policy)
    select new.quote_id,r.customer_id,r.service_id,new.id,g.policy
    from public.booking_requests r join booking_engine.quote_guidance g on g.quote_id=new.quote_id
    where r.id=new.request_id and (new.actor_id=r.customer_id or (new.kind='rescheduled' and exists(
      select from booking_engine.v1_reschedules change join public.booking_quotes q on q.id=new.quote_id
      where q.operation_id=change.id and change.booking_id=r.id and change.state in ('pending','approved')
        and q.starts_at=change.requested_start
    ))) and (g.policy ? 'business_policy_version' or g.policy ? 'service_policy_version')
    on conflict(quote_id) do nothing;
  return new;
end $$;

revoke all on function booking_engine.accept_reserved_quote(uuid,uuid,uuid),
  public.favored_approve_reschedule(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.favored_approve_reschedule(uuid,uuid) to authenticated;

notify pgrst, 'reload schema';
