alter table public.services add column display_order integer check(display_order between 1 and 10000);
grant insert (display_order),update (display_order) on public.services to authenticated;

create table public.booking_windows (
  business_id uuid primary key references public.businesses(id),
  advance_minutes integer not null default 0 check (advance_minutes between 0 and 10080),
  horizon_days integer not null default 90 check (horizon_days between 1 and 90),
  check (advance_minutes < horizon_days * 1440)
);
alter table public.booking_windows enable row level security;
revoke all on public.booking_windows from public,anon,authenticated,service_role;
grant select, insert, update on public.booking_windows to authenticated;
create policy own_booking_windows on public.booking_windows to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=(select auth.uid()) and b.status<>'suspended'))
  with check (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=(select auth.uid()) and b.status<>'suspended'));

create or replace function booking_engine.is_bookable(for_business uuid, zone text, starts timestamptz)
returns boolean language sql volatile security definer set search_path='' as $$
  select starts is not null and isfinite(starts) and starts>clock_timestamp()
    and starts>=clock_timestamp()+make_interval(mins=>coalesce(w.advance_minutes,0))
    and (starts at time zone zone)::date <= (clock_timestamp() at time zone zone)::date + coalesce(w.horizon_days,90)
    and extract(second from starts)=0 and extract(minute from starts at time zone zone)::integer % 15=0
  from (values ($1)) b(id) left join public.booking_windows w on w.business_id=b.id;
$$;

create or replace function booking_engine.slots(business public.businesses, local_day date, minutes integer, buffered integer, except_request uuid)
returns table (starts_at timestamptz) language plpgsql stable set search_path = '' as $$
declare first_minute timestamptz; last_minute timestamptz; opening tstzmultirange; notice integer; horizon integer;
begin
  select coalesce(w.advance_minutes,0),coalesce(w.horizon_days,90) into notice,horizon
  from (values (business.id)) b(id) left join public.booking_windows w on w.business_id=b.id;
  if not isfinite(local_day) or local_day not between (now() at time zone business.timezone)::date
       and (now() at time zone business.timezone)::date + horizon
     or minutes not between 5 and 1440 or buffered not between 0 and 180 then return; end if;
  first_minute := (local_day::timestamp at time zone business.timezone) - interval '2 hours';
  last_minute := ((local_day + 1)::timestamp at time zone business.timezone) + interval '2 hours';
  opening := booking_engine.open_ranges(business.id, business.timezone, first_minute,
    last_minute + make_interval(mins => minutes + buffered));
  return query select g.starts
  from generate_series(first_minute, last_minute, interval '15 minutes') as g(starts)
  cross join lateral (select tstzrange(g.starts, g.starts + make_interval(mins => minutes + buffered), '[)') as span) t
  where g.starts > now() and g.starts>=now()+make_interval(mins=>notice) and (g.starts at time zone business.timezone)::date = local_day
    and opening @> t.span and booking_engine.fits(business.id, t.span, except_request)
  order by g.starts;
end;
$$;

create or replace function booking_engine.menu(wanted_slug text, private_link boolean)
returns table (name text, professional_name text, city text, region text, timezone text, is_demo boolean,
  service_id uuid, service_name text, description text, duration_minutes integer, buffer_minutes integer,
  labor_cents integer, materials_cents integer, currency text)
language sql stable security definer set search_path = '' as $$
  select b.name, b.professional_name, b.city, b.region, b.timezone, b.is_demo, s.id, s.name, s.description,
    s.duration_minutes, s.buffer_minutes, s.labor_cents, s.materials_cents, s.currency
  from booking_engine.booking_business(wanted_slug, private_link) b
  left join public.services s on s.business_id = b.id and s.active
  where b.id is not null
  order by s.display_order nulls last, s.created_at, s.id;
$$;

notify pgrst, 'reload schema';
