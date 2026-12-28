alter table public.booking_requests add column instant_checkout boolean not null default false;

create function stripe_sandbox.instant_terms(profile_slug text, service_ref uuid, merchant text)
returns text language sql stable security definer set search_path='' as $$
  select policy.cancellation_terms from public.businesses b
  join public.booking_settings policy on policy.business_id=b.id
  join public.services s on s.business_id=b.id
  join stripe_sandbox.merchant_accounts m on m.business_id=b.id and m.account_id=merchant
  where b.slug=profile_slug and b.status='published' and b.visibility in ('public','marketplace_opt_in')
    and s.id=service_ref and s.active and s.booking_mode='instant'
    and s.labor_cents+s.materials_cents>0
    and nullif(btrim(s.menu_details->>'bookingRestrictions'),'') is null
    and (s.menu_details->>'addOnMode' is distinct from 'quote' or nullif(btrim(s.menu_details->>'addOn'),'') is null);
$$;

create function stripe_sandbox.reserve_instant(actor uuid, operation uuid, profile_slug text, service_ref uuid,
  starts timestamptz, add_ons uuid[], expected_total integer, expected_minutes integer, accepted_terms text, merchant text, notes text)
returns uuid language plpgsql security definer set search_path='' as $$
declare b public.businesses; s public.services; settings public.booking_settings; previous public.booking_requests;
  options record; hold_until timestamptz; span tstzrange; quote uuid;
begin
  if not exists(select from auth.users where id=actor and email_confirmed_at is not null and not is_anonymous) then
    raise exception 'A verified customer is required.' using errcode='42501';
  end if;
  select * into b from public.businesses where slug=profile_slug for update;
  if b.id is null or b.owner_id=actor then raise exception 'Instant booking is unavailable.' using errcode='42501'; end if;
  select * into previous from public.booking_requests where id=operation;
  if previous.id is not null then
    if previous.customer_id=actor and previous.business_id=b.id and previous.service_id=service_ref
      and previous.requested_start=starts and previous.status='awaiting_confirmation' and previous.instant_checkout
      and previous.labor_cents+previous.materials_cents=expected_total and previous.duration_minutes=expected_minutes
      and (select coalesce(array_agg((item->>'id')::uuid order by (item->>'id')::uuid),'{}'::uuid[])
            from jsonb_array_elements(previous.selected_add_ons) item)
          = (select coalesce(array_agg(id order by id),'{}'::uuid[]) from unnest(add_ons) id)
      and exists(select from public.booking_quotes q where q.id=previous.pending_quote_id and q.cancellation_terms=accepted_terms)
      and exists(select from stripe_sandbox.payment_routes r where r.booking_id=operation and r.merchant_account_id=merchant) then
      return previous.pending_quote_id;
    end if;
    raise exception 'This booking attempt is no longer available.' using errcode='22023';
  end if;
  select * into s from public.services where id=service_ref and business_id=b.id for share;
  select * into settings from public.booking_settings where business_id=b.id for share;
  if accepted_terms is null or accepted_terms is distinct from stripe_sandbox.instant_terms(profile_slug,service_ref,merchant)
    or not booking_engine.is_bookable(b.id,b.timezone,starts) then
    raise exception 'Instant booking terms or availability changed.' using errcode='22023';
  end if;
  select * into options from booking_engine.priced_options(s,add_ons);
  if expected_total is distinct from s.labor_cents+s.materials_cents+options.cents
     or expected_minutes is distinct from s.duration_minutes+options.minutes then
    raise exception 'The service price or duration changed.' using errcode='22023';
  end if;
  perform booking_engine.expire(b.id);
  span:=tstzrange(starts,starts+make_interval(mins=>expected_minutes+s.buffer_minutes),'[)');
  if not (booking_engine.open_ranges(b.id,b.timezone,lower(span),upper(span)) @> span)
    or not booking_engine.fits(b.id,span,null) then
    raise exception 'This time is no longer available.' using errcode='23P01';
  end if;
  hold_until:=least(starts,clock_timestamp()+make_interval(mins=>least(settings.hold_minutes,30)));
  insert into public.booking_requests(id,business_id,customer_id,service_id,business_name,service_name,timezone,
    requested_start,duration_minutes,buffer_minutes,labor_cents,materials_cents,currency,intake,request_expires_at,selected_add_ons,instant_checkout)
    values(operation,b.id,actor,s.id,b.name,s.name,b.timezone,starts,expected_minutes,s.buffer_minutes,
      s.labor_cents+options.cents,s.materials_cents,s.currency,coalesce(notes,''),hold_until,options.snapshot,true);
  insert into public.booking_quotes(request_id,operation_id,version,starts_at,timezone,duration_minutes,
    buffer_minutes,labor_cents,materials_cents,currency,cancellation_terms,share_address,expires_at)
    values(operation,operation,1,starts,b.timezone,expected_minutes,s.buffer_minutes,s.labor_cents+options.cents,
      s.materials_cents,s.currency,accepted_terms,false,hold_until) returning id into quote;
  insert into public.booking_reservations(business_id,request_id,quote_id,occupied,status,expires_at)
    values(b.id,operation,quote,span,'held',hold_until);
  update public.booking_requests set status='awaiting_confirmation',pending_quote_id=quote where id=operation;
  insert into stripe_sandbox.payment_routes(booking_id,business_id,architecture,merchant_account_id)
    values(operation,b.id,'direct_v1',merchant);
  return quote;
end $$;

revoke execute on function stripe_sandbox.instant_terms(text,uuid,text),
  stripe_sandbox.reserve_instant(uuid,uuid,text,uuid,timestamptz,uuid[],integer,integer,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function stripe_sandbox.instant_terms(text,uuid,text),
  stripe_sandbox.reserve_instant(uuid,uuid,text,uuid,timestamptz,uuid[],integer,integer,text,text,text)
  to beauty_sandbox_worker;


-- A stylist cannot replace a customer-authorized quote while instant payment is pending.
create function booking_engine.protect_instant_quote() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from public.booking_requests r where r.id=new.request_id and r.instant_checkout
    and r.status='awaiting_confirmation') then
    raise exception 'An instant booking is awaiting payment.' using errcode='22023';
  end if;
  return new;
end $$;
revoke execute on function booking_engine.protect_instant_quote() from public,anon,authenticated,service_role;
create trigger protect_instant_quote before insert on public.booking_quotes
for each row execute function booking_engine.protect_instant_quote();
