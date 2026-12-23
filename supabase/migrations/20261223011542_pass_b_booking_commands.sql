-- Public RPCs are invoker wrappers. Privileged implementations live outside exposed API schemas.
-- Each mutating command authenticates the actor and locks the owning business before touching the calendar.

create function booking_engine.actor() returns uuid
language plpgsql stable set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or not exists (
    select 1 from auth.users where id = uid and email_confirmed_at is not null and not is_anonymous
  ) then raise exception 'Confirm your email to continue.' using errcode = '42501'; end if;
  return uid;
end;
$$;

create function booking_engine.owner_business() returns public.businesses
language plpgsql set search_path = '' as $$
declare uid uuid := booking_engine.actor(); business public.businesses;
begin
  select * into business from public.businesses where owner_id = uid for update;
  if business.id is null or business.status = 'suspended' then
    raise exception 'This workspace is unavailable.' using errcode = '42501';
  end if;
  return business;
end;
$$;

create function booking_engine.booking_business(wanted_slug text, private_link boolean) returns public.businesses
language sql stable set search_path = '' as $$
  select b.* from public.businesses b
  where b.slug = wanted_slug and b.status = 'published' and (
    (not private_link and b.visibility in ('public', 'marketplace_opt_in')) or
    (private_link and b.visibility = 'invite_only' and exists (
      select 1 from public.booking_invites i
      where i.business_id = b.id and i.redeemed_by = auth.uid() and i.revoked_at is null and i.expires_at > now()
    ))
  );
$$;

create function booking_engine.lock_request(wanted uuid, acting_user uuid) returns public.booking_requests
language plpgsql set search_path = '' as $$
declare item public.booking_requests;
begin
  perform 1 from public.businesses b join public.booking_requests r on r.business_id = b.id
  where r.id = wanted and (r.customer_id = acting_user or b.owner_id = acting_user)
    for update of b;
  if not found then raise exception 'Booking unavailable.' using errcode = '42501'; end if;
  select * into item from public.booking_requests where id = wanted for update;
  if item.id is null then raise exception 'Booking unavailable.' using errcode = '42501'; end if;
  return item;
end;
$$;

create function booking_engine.event(wanted uuid, actor_id uuid, quote_id uuid, event_kind text,
  previous public.booking_status, next_status public.booking_status, event_reason text default '')
returns void language sql set search_path = '' as $$
  insert into public.booking_events (request_id, actor_id, quote_id, kind, old_status, new_status, reason)
  values (wanted, actor_id, quote_id, event_kind, previous, next_status, event_reason);
$$;

create function booking_engine.expire(for_business uuid) returns void
language plpgsql set search_path = '' as $$
declare item record;
begin
  update public.booking_reservations set status = 'released'
  where business_id = for_business and status = 'held' and expires_at <= clock_timestamp();
  for item in
    select r.id, r.status, r.pending_quote_id
    from public.booking_requests r left join public.booking_quotes q on q.id = r.pending_quote_id
    where r.business_id = for_business and (
      (r.status = 'requested' and r.request_expires_at <= clock_timestamp()) or q.expires_at <= clock_timestamp()
    )
  loop
    if item.status = 'confirmed' then
      update public.booking_requests set pending_quote_id = null where id = item.id;
      perform booking_engine.event(item.id, null, item.pending_quote_id, 'hold_expired', 'confirmed', 'confirmed',
        'The alternate time expired. The original appointment is still confirmed.');
    else
      update public.booking_requests set status = 'expired', pending_quote_id = null where id = item.id;
      perform booking_engine.event(item.id, null, item.pending_quote_id, 'expired', item.status, 'expired',
        'The time to respond has passed.');
    end if;
  end loop;
end;
$$;

-- Build the open UTC intervals by projecting whole minutes into the current studio wall clock.
-- A skipped minute has no UTC candidate. A repeated minute can map to two distinct UTC instants.
create function booking_engine.open_ranges(for_business uuid, zone text, first_minute timestamptz, until_time timestamptz)
returns tstzmultirange language sql stable set search_path = '' as $$
  with local_minutes as (
    select instant, (instant at time zone zone)::date as d,
      extract(hour from instant at time zone zone)::integer * 60 +
        extract(minute from instant at time zone zone)::integer as m,
      extract(dow from instant at time zone zone)::integer as weekday
    from generate_series(first_minute, until_time - interval '1 minute', interval '1 minute') as g(instant)
  )
  select coalesce(range_agg(tstzrange(instant, instant + interval '1 minute', '[)')), '{}'::tstzmultirange)
  from local_minutes l
  left join public.availability_exceptions today on today.business_id = for_business and today.local_date = l.d
  left join public.availability_exceptions yesterday on yesterday.business_id = for_business and yesterday.local_date = l.d - 1
  where case when today.id is not null then
    not today.closed and l.m >= today.opens and l.m < today.closes
  else
    exists (
      select 1 from public.availability_rules w
      where w.business_id = for_business and (
        (w.weekday = l.weekday and l.m >= w.opens and l.m < w.closes) or
        (yesterday.id is null and w.weekday = (l.weekday + 6) % 7 and l.m + 1440 < w.closes)
      )
    ) or (yesterday.id is not null and not yesterday.closed and l.m + 1440 < yesterday.closes)
  end;
$$;

create function booking_engine.is_bookable(for_business uuid, zone text, starts timestamptz)
returns boolean language sql volatile set search_path = '' as $$
  select starts is not null and isfinite(starts) and starts > clock_timestamp()
    and (starts at time zone zone)::date <= (clock_timestamp() at time zone zone)::date + 90
    and extract(second from starts) = 0 and extract(minute from starts at time zone zone)::integer % 15 = 0;
$$;

create function booking_engine.fits(for_business uuid, occupied tstzrange, except_request uuid)
returns boolean language sql volatile set search_path = '' as $$
  select not exists (
    select 1 from public.booking_reservations r
    where r.business_id = for_business and r.occupied && $2
      and r.request_id is distinct from except_request and r.status in ('held', 'confirmed')
      and (r.status = 'confirmed' or r.expires_at > clock_timestamp())
  );
$$;

create function booking_engine.slots(business public.businesses, local_day date, minutes integer, buffered integer, except_request uuid)
returns table (starts_at timestamptz) language plpgsql stable set search_path = '' as $$
declare first_minute timestamptz; last_minute timestamptz; opening tstzmultirange;
begin
  if not isfinite(local_day) or local_day not between (now() at time zone business.timezone)::date
       and (now() at time zone business.timezone)::date + 90
     or minutes not between 5 and 1440 or buffered not between 0 and 180 then return; end if;
  first_minute := (local_day::timestamp at time zone business.timezone) - interval '2 hours';
  last_minute := ((local_day + 1)::timestamp at time zone business.timezone) + interval '2 hours';
  opening := booking_engine.open_ranges(business.id, business.timezone, first_minute,
    last_minute + make_interval(mins => minutes + buffered));
  return query select g.starts
  from generate_series(first_minute, last_minute, interval '15 minutes') as g(starts)
  cross join lateral (select tstzrange(g.starts, g.starts + make_interval(mins => minutes + buffered), '[)') as span) t
  where g.starts > now() and (g.starts at time zone business.timezone)::date = local_day
    and opening @> t.span and booking_engine.fits(business.id, t.span, except_request)
  order by g.starts;
end;
$$;

create function booking_engine.menu(wanted_slug text, private_link boolean)
returns table (name text, professional_name text, city text, region text, timezone text, is_demo boolean,
  service_id uuid, service_name text, description text, duration_minutes integer, buffer_minutes integer,
  labor_cents integer, materials_cents integer, currency text)
language sql stable security definer set search_path = '' as $$
  select b.name, b.professional_name, b.city, b.region, b.timezone, b.is_demo, s.id, s.name, s.description,
    s.duration_minutes, s.buffer_minutes, s.labor_cents, s.materials_cents, s.currency
  from booking_engine.booking_business(wanted_slug, private_link) b
  left join public.services s on s.business_id = b.id and s.active
  where b.id is not null
  order by s.created_at, s.id;
$$;

create function booking_engine.public_slots(wanted_slug text, wanted_service uuid, local_day date, private_link boolean)
returns table (starts_at timestamptz) language plpgsql stable security definer set search_path = '' as $$
declare business public.businesses; service public.services;
begin
  business := booking_engine.booking_business(wanted_slug, private_link);
  select * into service from public.services where id = wanted_service and business_id = business.id and active;
  if service.id is null then return; end if;
  return query select s.starts_at from booking_engine.slots(business, local_day, service.duration_minutes, service.buffer_minutes, null) s;
end;
$$;

create function booking_engine.owner_slots(wanted_request uuid, local_day date, minutes integer)
returns table (starts_at timestamptz) language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := booking_engine.actor(); business public.businesses; item public.booking_requests; accepted public.booking_quotes;
begin
  select * into item from public.booking_requests where id = wanted_request;
  select * into business from public.businesses where id = item.business_id and owner_id = uid;
  if business.id is null or business.status = 'suspended' then
    raise exception 'Booking unavailable.' using errcode = '42501';
  end if;
  select q.* into accepted from public.bookings b join public.booking_quotes q on q.id = b.active_quote_id where b.id = item.id;
  return query select s.starts_at
    from booking_engine.slots(business, local_day, coalesce(accepted.duration_minutes, minutes),
      coalesce(accepted.buffer_minutes, item.buffer_minutes), item.id) s;
end;
$$;

create function booking_engine.schedule_change(operation text, weekday smallint, local_day date,
  opens integer, closes integer, row_id uuid, hold_minutes integer, terms text) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.businesses := booking_engine.owner_business();
begin
  case operation
    when 'weekly' then
      insert into public.availability_rules (business_id, weekday, opens, closes)
      values (b.id, weekday, opens, closes) on conflict do nothing;
    when 'closed', 'override' then
      insert into public.availability_exceptions (business_id, local_date, closed, opens, closes)
      values (b.id, local_day, operation = 'closed', case when operation = 'closed' then 0 else opens end,
        case when operation = 'closed' then 0 else closes end)
      on conflict (business_id, local_date) do update
        set closed = excluded.closed, opens = excluded.opens, closes = excluded.closes;
    when 'remove_weekly' then
      delete from public.availability_rules r where r.id = row_id and r.business_id = b.id;
    when 'remove_exception' then
      delete from public.availability_exceptions r where r.id = row_id and r.business_id = b.id;
    when 'settings' then
      insert into public.booking_settings (business_id, hold_minutes, cancellation_terms)
      values (b.id, hold_minutes, btrim(terms)) on conflict (business_id) do update
        set hold_minutes = excluded.hold_minutes, cancellation_terms = excluded.cancellation_terms;
    else raise exception 'Unknown schedule change.' using errcode = '22023';
  end case;
end;
$$;

create function booking_engine.invite_create(valid_hours integer) returns text
language plpgsql security definer set search_path = '' as $$
declare b public.businesses := booking_engine.owner_business();
  token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if b.status <> 'published' or b.visibility <> 'invite_only' or valid_hours is null or valid_hours not between 1 and 168 then
    raise exception 'Publish an invite-only profile and select a valid lifetime.' using errcode = '22023';
  end if;
  insert into public.booking_invites (business_id, token_hash, expires_at)
  values (b.id, extensions.digest(token, 'sha256'), clock_timestamp() + make_interval(hours => valid_hours));
  return token;
end;
$$;

create function booking_engine.invite_revoke(wanted uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.businesses := booking_engine.owner_business();
begin
  update public.booking_invites set revoked_at = coalesce(revoked_at, clock_timestamp()) where id = wanted and business_id = b.id;
  if not found then raise exception 'Invitation unavailable.' using errcode = '42501'; end if;
end;
$$;

create function booking_engine.invite_redeem(token text) returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := booking_engine.actor(); b public.businesses; invite public.booking_invites;
begin
  if token is null or token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invitation unavailable.' using errcode = '42501';
  end if;
  select business.* into b from public.businesses business join public.booking_invites i on i.business_id = business.id
    where i.token_hash = extensions.digest(token, 'sha256') for update of business;
  select * into invite from public.booking_invites where token_hash = extensions.digest(token, 'sha256') for update;
  if invite.id is null or b.status <> 'published' or b.visibility <> 'invite_only' or b.owner_id = uid
     or invite.expires_at <= clock_timestamp() or invite.revoked_at is not null
     or (invite.redeemed_by is not null and invite.redeemed_by <> uid) then
    raise exception 'Invitation unavailable.' using errcode = '42501';
  end if;
  if invite.redeemed_by is null then
    update public.booking_invites set redeemed_by = uid, redeemed_at = clock_timestamp() where id = invite.id;
  end if;
  return b.slug;
end;
$$;

create function booking_engine.request_create(request_key uuid, wanted_slug text, wanted_service uuid,
  starts timestamptz, intake_notes text, private_link boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := booking_engine.actor();
  b public.businesses; s public.services; invite uuid; span tstzrange; previous public.booking_requests;
begin
  select * into previous from public.booking_requests where id = request_key and customer_id = uid;
  if previous.id is not null then return previous.id; end if;

  select * into b from public.businesses where slug = wanted_slug for update;
  select * into previous from public.booking_requests where id = request_key and customer_id = uid;
  if previous.id is not null then return previous.id; end if;
  b := booking_engine.booking_business(wanted_slug, private_link);
  if b.id is null or b.owner_id = uid then raise exception 'This booking page is unavailable.' using errcode = '42501'; end if;

  if private_link then
    select i.id into invite from public.booking_invites i
    where i.business_id = b.id and i.redeemed_by = uid and i.revoked_at is null and i.expires_at > clock_timestamp()
      and not exists (select 1 from public.booking_requests r where r.invite_id = i.id)
    order by i.expires_at, i.id limit 1;
    if invite is null then raise exception 'This invitation has already been used.' using errcode = '42501'; end if;
  end if;

  select * into s from public.services where id = wanted_service and business_id = b.id and active for share;
  if s.id is null or not booking_engine.is_bookable(b.id, b.timezone, starts) then
    raise exception 'Choose an available appointment time.' using errcode = '22023';
  end if;
  perform booking_engine.expire(b.id);
  span := tstzrange(starts, starts + make_interval(mins => s.duration_minutes + s.buffer_minutes), '[)');
  if not (booking_engine.open_ranges(b.id, b.timezone, lower(span), upper(span)) @> span)
     or not booking_engine.fits(b.id, span, null) then
    raise exception 'This time is unavailable. Select another time.' using errcode = '23P01';
  end if;

  insert into public.booking_requests (id, business_id, customer_id, service_id, invite_id, business_name,
    service_name, timezone, requested_start, duration_minutes, buffer_minutes, labor_cents, materials_cents,
    currency, intake, request_expires_at)
  values (request_key, b.id, uid, s.id, invite, b.name, s.name, b.timezone, starts, s.duration_minutes,
    s.buffer_minutes, s.labor_cents, s.materials_cents, s.currency, btrim(coalesce(intake_notes, '')),
    least(starts, clock_timestamp() + interval '48 hours'));
  perform booking_engine.event(request_key, uid, null, 'requested', null, 'requested');
  return request_key;
end;
$$;

create function booking_engine.quote_offer(wanted uuid, operation uuid, starts timestamptz,
  minutes integer, labor integer, materials integer, disclose_address boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := booking_engine.actor(); item public.booking_requests; business public.businesses;
  prior public.bookings; accepted public.booking_quotes; setting public.booking_settings;
  created_quote uuid; next_version integer; span tstzrange; deadline timestamptz;
  buffered integer; policy_terms text; captured_address text; resulting_status public.booking_status;
begin
  item := booking_engine.lock_request(wanted, uid);
  select * into business from public.businesses where id = item.business_id and owner_id = uid;
  if business.id is null or business.status = 'suspended' then
    raise exception 'Only the professional can offer a time.' using errcode = '42501';
  end if;
  select id into created_quote from public.booking_quotes where request_id = wanted and operation_id = operation;
  if created_quote is not null then return created_quote; end if;

  perform booking_engine.expire(business.id);
  select * into item from public.booking_requests where id = wanted;
  if item.status = 'expired' then return null; end if;
  if item.status not in ('requested', 'awaiting_confirmation', 'confirmed') then
    raise exception 'This booking is no longer open for changes.' using errcode = '22023';
  end if;
  select * into prior from public.bookings where id = wanted;
  select * into setting from public.booking_settings where business_id = business.id;
  buffered := item.buffer_minutes;
  policy_terms := coalesce(setting.cancellation_terms,
    'Either participant can cancel online before the appointment starts. No payment is collected here.');
  resulting_status := 'awaiting_confirmation';

  if item.status = 'confirmed' then
    if prior.starts_at <= clock_timestamp() or starts = prior.starts_at then
      raise exception 'Choose a different time before the current appointment starts.' using errcode = '22023';
    end if;
    select * into accepted from public.booking_quotes where id = prior.active_quote_id;
    minutes := accepted.duration_minutes;
    labor := accepted.labor_cents;
    materials := accepted.materials_cents;
    buffered := accepted.buffer_minutes;
    policy_terms := accepted.cancellation_terms;
    disclose_address := accepted.share_address;
    select exact_address into captured_address from booking_engine.quote_addresses where quote_id = accepted.id;
    resulting_status := 'confirmed';
  elsif disclose_address then
    select exact_address into captured_address from public.business_private_details where business_id = business.id;
    if nullif(btrim(captured_address), '') is null then
      raise exception 'Save an address before offering to share it.' using errcode = '22023';
    end if;
  end if;

  if not booking_engine.is_bookable(business.id, business.timezone, starts) or minutes is null
     or minutes not between 5 and 1440 or labor is null or labor not between 0 and 9999999
     or materials is null or materials not between 0 and 9999999 then
    raise exception 'Choose a valid time, duration and price.' using errcode = '22023';
  end if;
  span := tstzrange(starts, starts + make_interval(mins => minutes + buffered), '[)');
  if not (booking_engine.open_ranges(business.id, business.timezone, lower(span), upper(span)) @> span)
     or not booking_engine.fits(business.id, span, wanted) then
    raise exception 'This time is unavailable. Select another time.' using errcode = '23P01';
  end if;
  deadline := least(starts, prior.starts_at, clock_timestamp() + make_interval(mins => coalesce(setting.hold_minutes, 15)));
  select coalesce(max(version), 0) + 1 into next_version from public.booking_quotes where request_id = wanted;

  update public.booking_reservations set status = 'released' where request_id = wanted and status = 'held';
  insert into public.booking_quotes (request_id, operation_id, version, starts_at, timezone, duration_minutes,
    buffer_minutes, labor_cents, materials_cents, currency, cancellation_terms, share_address, expires_at)
  values (wanted, operation, next_version, starts, business.timezone, minutes, buffered, labor, materials,
    item.currency, policy_terms, coalesce(disclose_address, false), deadline)
    returning id into created_quote;
  if captured_address is not null then
    insert into booking_engine.quote_addresses values (created_quote, captured_address);
  end if;
  insert into public.booking_reservations (business_id, request_id, quote_id, occupied, status, expires_at)
    values (business.id, wanted, created_quote, span, 'held', deadline);
  update public.booking_requests set pending_quote_id = created_quote, status = resulting_status where id = wanted;
  perform booking_engine.event(wanted, uid, created_quote,
    case when resulting_status = 'confirmed' then 'reschedule_offered' else 'quoted' end, item.status, resulting_status);
  return created_quote;
end;
$$;

create function booking_engine.quote_accept(wanted uuid, version_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := booking_engine.actor(); item public.booking_requests; quote public.booking_quotes;
  claimed_hold uuid; scheduled_end timestamptz; captured_address text;
begin
  item := booking_engine.lock_request(wanted, uid);
  if item.customer_id <> uid then raise exception 'Only the customer can accept.' using errcode = '42501'; end if;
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

create function booking_engine.transition(wanted uuid, operation text, reason text, version_id uuid) returns public.booking_status
language plpgsql security definer set search_path = '' as $$
declare uid uuid := booking_engine.actor(); item public.booking_requests; prior public.bookings;
  owner boolean; suspended boolean; next_status public.booking_status; event_kind text;
begin
  item := booking_engine.lock_request(wanted, uid);
  select owner_id = uid, status = 'suspended' into owner, suspended from public.businesses where id = item.business_id;
  perform booking_engine.expire(item.business_id);
  select * into item from public.booking_requests where id = wanted;
  select * into prior from public.bookings where id = wanted;
  if operation = 'refresh' then return item.status; end if;

  if operation = 'reject_alternate' and not owner then
    if item.status = 'confirmed' and item.pending_quote_id = version_id then
      update public.booking_reservations set status = 'released' where quote_id = version_id and status = 'held';
      update public.booking_requests set pending_quote_id = null where id = wanted;
      perform booking_engine.event(wanted, uid, version_id, 'reschedule_rejected', 'confirmed', 'confirmed', 'Customer kept the original time.');
    end if;
    return item.status;
  end if;

  case
    when operation = 'cancel' then
      next_status := case when owner then 'cancelled_professional' else 'cancelled_customer' end;
      event_kind := 'cancelled';
      if item.status = next_status then return item.status; end if;
      if item.status not in ('requested', 'awaiting_confirmation', 'confirmed')
        or prior.starts_at <= clock_timestamp() then
        return item.status;
      end if;
    when operation = 'decline' and owner then
      next_status := 'declined';
      event_kind := 'declined';
      if item.status not in ('requested', 'awaiting_confirmation') then return item.status; end if;
    when operation = 'start' and owner and not suspended then
      next_status := 'in_progress';
      event_kind := 'in_progress';
      if item.status <> 'confirmed' or prior.starts_at > clock_timestamp() then return item.status; end if;
    when operation = 'complete' and owner and not suspended then
      next_status := 'completed';
      event_kind := 'completed';
      if item.status <> 'in_progress' then return item.status; end if;
    when operation = 'no_show' and owner and not suspended then
      next_status := 'no_show';
      event_kind := 'no_show';
      if item.status <> 'confirmed' or prior.ends_at > clock_timestamp() then return item.status; end if;
    else raise exception 'This action is unavailable to you.' using errcode = '42501';
  end case;

  update public.booking_reservations set status = 'released'
  where request_id = wanted and (
    status = 'held' or (status = 'confirmed' and next_status in ('cancelled_professional', 'cancelled_customer'))
  );
  update public.booking_requests set status = next_status, pending_quote_id = null where id = wanted;
  perform booking_engine.event(wanted, uid, coalesce(item.pending_quote_id, prior.active_quote_id),
    event_kind, item.status, next_status, btrim(coalesce(reason, '')));
  return next_status;
end;
$$;

create function public.booking_menu(wanted_slug text, private_link boolean)
returns table (name text, professional_name text, city text, region text, timezone text, is_demo boolean,
  service_id uuid, service_name text, description text, duration_minutes integer, buffer_minutes integer,
  labor_cents integer, materials_cents integer, currency text)
language sql stable set search_path = '' as $$ select * from booking_engine.menu(wanted_slug, private_link); $$;

create function public.booking_slots(wanted_slug text, wanted_service uuid, local_day date, private_link boolean)
returns table (starts_at timestamptz) language sql stable set search_path = '' as $$
  select * from booking_engine.public_slots(wanted_slug, wanted_service, local_day, private_link);
$$;
create function public.booking_owner_slots(wanted_request uuid, local_day date, minutes integer)
returns table (starts_at timestamptz) language sql stable set search_path = '' as $$
  select * from booking_engine.owner_slots(wanted_request, local_day, minutes);
$$;

create function public.booking_schedule_change(operation text, weekday smallint, local_day date,
  opens integer, closes integer, row_id uuid, hold_minutes integer, terms text) returns void
language sql set search_path = '' as $$
  select booking_engine.schedule_change(operation, weekday, local_day, opens, closes, row_id, hold_minutes, terms);
$$;
create function public.booking_invite_create(valid_hours integer) returns text
language sql set search_path = '' as $$ select booking_engine.invite_create(valid_hours); $$;
create function public.booking_invite_revoke(wanted uuid) returns void
language sql set search_path = '' as $$ select booking_engine.invite_revoke(wanted); $$;
create function public.booking_invite_redeem(token text) returns text
language sql set search_path = '' as $$ select booking_engine.invite_redeem(token); $$;
create function public.booking_request_create(request_key uuid, wanted_slug text, wanted_service uuid,
  starts timestamptz, intake_notes text, private_link boolean) returns uuid
language sql set search_path = '' as $$
  select booking_engine.request_create(request_key, wanted_slug, wanted_service, starts, intake_notes, private_link);
$$;
create function public.booking_quote_offer(wanted uuid, operation uuid, starts timestamptz, minutes integer,
  labor integer, materials integer, disclose_address boolean) returns uuid
language sql set search_path = '' as $$
  select booking_engine.quote_offer(wanted, operation, starts, minutes, labor, materials, disclose_address);
$$;
create function public.booking_quote_accept(wanted uuid, version_id uuid) returns uuid
language sql set search_path = '' as $$ select booking_engine.quote_accept(wanted, version_id); $$;
create function public.booking_transition(wanted uuid, operation text, reason text, version_id uuid) returns public.booking_status
language sql set search_path = '' as $$ select booking_engine.transition(wanted, operation, reason, version_id); $$;

revoke execute on all functions in schema booking_engine from public, anon, authenticated;
grant usage on schema booking_engine to anon, authenticated;
revoke execute on function public.booking_menu(text, boolean), public.booking_slots(text, uuid, date, boolean)
  from public, anon, authenticated;
grant execute on function public.booking_menu(text, boolean), public.booking_slots(text, uuid, date, boolean),
  booking_engine.menu(text, boolean), booking_engine.public_slots(text, uuid, date, boolean) to anon, authenticated;

revoke execute on function public.booking_owner_slots(uuid, date, integer),
  public.booking_schedule_change(text, smallint, date, integer, integer, uuid, integer, text),
  public.booking_invite_create(integer), public.booking_invite_revoke(uuid), public.booking_invite_redeem(text),
  public.booking_request_create(uuid, text, uuid, timestamptz, text, boolean),
  public.booking_quote_offer(uuid, uuid, timestamptz, integer, integer, integer, boolean),
  public.booking_quote_accept(uuid, uuid), public.booking_transition(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.booking_owner_slots(uuid, date, integer),
  public.booking_schedule_change(text, smallint, date, integer, integer, uuid, integer, text),
  public.booking_invite_create(integer), public.booking_invite_revoke(uuid), public.booking_invite_redeem(text),
  public.booking_request_create(uuid, text, uuid, timestamptz, text, boolean),
  public.booking_quote_offer(uuid, uuid, timestamptz, integer, integer, integer, boolean),
  public.booking_quote_accept(uuid, uuid), public.booking_transition(uuid, text, text, uuid),
  booking_engine.owner_slots(uuid, date, integer),
  booking_engine.schedule_change(text, smallint, date, integer, integer, uuid, integer, text),
  booking_engine.invite_create(integer), booking_engine.invite_revoke(uuid), booking_engine.invite_redeem(text),
  booking_engine.request_create(uuid, text, uuid, timestamptz, text, boolean),
  booking_engine.quote_offer(uuid, uuid, timestamptz, integer, integer, integer, boolean),
  booking_engine.quote_accept(uuid, uuid), booking_engine.transition(uuid, text, text, uuid) to authenticated;

notify pgrst, 'reload schema';
