alter table public.booking_requests add column selected_add_ons jsonb not null default '[]';
alter table public.booking_quotes add column selected_add_ons jsonb not null default '[]';

create function booking_engine.priced_options(s public.services, wanted uuid[])
returns table(cents integer, minutes integer, snapshot jsonb)
language plpgsql stable set search_path='' as $$
begin
  if wanted is null or cardinality(wanted)>12 then
    raise exception 'Select available add-ons.' using errcode='22023';
  end if;
  return query select coalesce(sum(a.price_cents),0)::integer,coalesce(sum(a.duration_minutes),0)::integer,
    coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'cents',a.price_cents,'minutes',a.duration_minutes)
      order by a.id),'[]'::jsonb)
    from public.service_add_ons a where a.business_id=s.business_id and a.id=any(wanted)
      and (s.menu_details->'addonIds') ? a.id::text
    having count(*)=cardinality(wanted) and s.duration_minutes+coalesce(sum(a.duration_minutes),0)<=1440
      and s.labor_cents+coalesce(sum(a.price_cents),0)<=9999999;
  if not found then raise exception 'An add-on is unavailable or no longer fits this service.' using errcode='22023'; end if;
end $$;
revoke execute on function booking_engine.priced_options(public.services,uuid[]) from public,anon,authenticated,service_role;

create function public.booking_request_create_priced(request_key uuid, wanted_slug text, wanted_service uuid,
  starts timestamptz, intake_notes text, private_link boolean, add_ons uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := booking_engine.actor();
  b public.businesses; s public.services; invite uuid; span tstzrange; previous public.booking_requests; options record;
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
  if s.booking_mode='instant' then
    raise exception 'Instant checkout is unavailable for this service.' using errcode='0A000';
  end if;
  select * into options from booking_engine.priced_options(s,add_ons);
  perform booking_engine.expire(b.id);
  span := tstzrange(starts, starts + make_interval(mins => s.duration_minutes + options.minutes + s.buffer_minutes), '[)');
  if not (booking_engine.open_ranges(b.id, b.timezone, lower(span), upper(span)) @> span)
     or not booking_engine.fits(b.id, span, null) then
    raise exception 'This time is unavailable. Select another time.' using errcode = '23P01';
  end if;

  insert into public.booking_requests (id, business_id, customer_id, service_id, invite_id, business_name,
    service_name, timezone, requested_start, duration_minutes, buffer_minutes, labor_cents, materials_cents,
    currency, intake, request_expires_at, selected_add_ons)
  values (request_key, b.id, uid, s.id, invite, b.name, s.name, b.timezone, starts, s.duration_minutes + options.minutes,
    s.buffer_minutes, s.labor_cents + options.cents, s.materials_cents, s.currency, btrim(coalesce(intake_notes, '')),
    least(starts, clock_timestamp() + interval '48 hours'), options.snapshot);
  perform booking_engine.event(request_key, uid, null, 'requested', null, 'requested');
  return request_key;
end;
$$;


revoke execute on function public.booking_request_create_priced(uuid,text,uuid,timestamptz,text,boolean,uuid[]) from public,anon,service_role;
grant execute on function public.booking_request_create_priced(uuid,text,uuid,timestamptz,text,boolean,uuid[]) to authenticated;

create function booking_engine.copy_quote_options() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  select selected_add_ons into new.selected_add_ons from public.booking_requests where id=new.request_id;
  return new;
end $$;
revoke execute on function booking_engine.copy_quote_options() from public,anon,authenticated,service_role;
create trigger quote_copies_requested_options before insert on public.booking_quotes
for each row execute function booking_engine.copy_quote_options();

create function public.booking_slots_priced(wanted_slug text, wanted_service uuid, local_day date,
  private_link boolean, add_ons uuid[])
returns table(starts_at timestamptz) language plpgsql stable security definer set search_path='' as $$
declare business public.businesses; service public.services; options record;
begin
  business:=booking_engine.booking_business(wanted_slug,private_link);
  select * into service from public.services where id=wanted_service and business_id=business.id and active;
  if service.id is null then return; end if;
  select * into options from booking_engine.priced_options(service,add_ons);
  return query select slot.starts_at from booking_engine.slots(business,local_day,
    service.duration_minutes+options.minutes,service.buffer_minutes,null) slot;
end $$;
revoke execute on function public.booking_slots_priced(text,uuid,date,boolean,uuid[]) from public,service_role;
grant execute on function public.booking_slots_priced(text,uuid,date,boolean,uuid[]) to anon,authenticated;

create function public.booking_service_modes(wanted_slug text, private_link boolean)
returns table(id uuid,mode public.booking_mode)
language sql stable security definer set search_path='' as $$
  select s.id,s.booking_mode from booking_engine.booking_business(wanted_slug,private_link) b
  join public.services s on s.business_id=b.id where s.active;
$$;
revoke execute on function public.booking_service_modes(text,boolean) from public,service_role;
grant execute on function public.booking_service_modes(text,boolean) to anon,authenticated;

-- Keep the existing RPC contract for callers with no configured add-ons.
create or replace function public.booking_request_create(request_key uuid, wanted_slug text, wanted_service uuid,
  starts timestamptz, intake_notes text, private_link boolean) returns uuid
language sql set search_path='' as $$
  select public.booking_request_create_priced(request_key,wanted_slug,wanted_service,starts,intake_notes,private_link,'{}'::uuid[]);
$$;
