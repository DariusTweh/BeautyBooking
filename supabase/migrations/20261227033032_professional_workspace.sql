alter table public.businesses add column setup_step smallint check (setup_step between 1 and 6);
grant insert (setup_step), update (setup_step) on public.businesses to authenticated;

create table public.service_add_ons (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  price_cents integer not null check (price_cents between 0 and 9999999),
  duration_minutes integer not null check (duration_minutes between 0 and 1440),
  unique (business_id, name)
);
alter table public.service_add_ons enable row level security;
create policy service_add_ons_owner on public.service_add_ons to authenticated
  using (exists (select from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())))
  with check (exists (select from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid()) and b.status <> 'suspended'));
revoke all on public.service_add_ons from public, anon, authenticated;
grant select on public.service_add_ons to authenticated;
grant insert (business_id, name, price_cents, duration_minutes), update (name, price_cents, duration_minutes)
  on public.service_add_ons to authenticated;

create function booking_engine.menu_add_ons(wanted_slug text, wanted_service uuid, private_link boolean)
returns table (id uuid, name text, price_cents integer, duration_minutes integer)
language sql stable security definer set search_path = '' as $$
  select a.id, a.name, a.price_cents, a.duration_minutes
  from booking_engine.booking_business(wanted_slug, private_link) b
  join public.services s on s.business_id = b.id and s.id = wanted_service and s.active
  join public.service_add_ons a on a.business_id = b.id and (s.menu_details->'addonIds') ? a.id::text
  order by a.name, a.id;
$$;
revoke all on function booking_engine.menu_add_ons(text, uuid, boolean) from public, anon, authenticated;
grant execute on function booking_engine.menu_add_ons(text, uuid, boolean) to anon, authenticated;
create function public.booking_menu_add_ons(wanted_slug text, wanted_service uuid, private_link boolean)
returns table (id uuid, name text, price_cents integer, duration_minutes integer)
language sql stable security invoker set search_path = '' as $$
  select * from booking_engine.menu_add_ons(wanted_slug, wanted_service, private_link);
$$;
revoke all on function public.booking_menu_add_ons(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.booking_menu_add_ons(text, uuid, boolean) to anon, authenticated;

create function booking_engine.replace_weekly_hours(windows jsonb, previous jsonb, expected_timezone text)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.businesses := booking_engine.owner_business();
  current_hours jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('weekday', r.weekday, 'opens', r.opens, 'closes', r.closes)
    order by r.weekday, r.opens, r.closes), '[]'::jsonb)
  into current_hours from public.availability_rules r where r.business_id = b.id;

  if current_hours is distinct from previous or b.timezone is distinct from expected_timezone then
    raise exception 'Availability was changed in another session.' using errcode = '40001';
  end if;
  if jsonb_typeof(windows) is distinct from 'array' or jsonb_array_length(windows) > 70 then
    raise exception 'Invalid weekly hours.' using errcode = '22023';
  end if;
  delete from public.availability_rules where business_id = b.id;
  insert into public.availability_rules (business_id, weekday, opens, closes)
  select b.id, w.weekday, w.opens, w.closes from jsonb_to_recordset(windows) w(weekday smallint, opens integer, closes integer);
end;
$$;
revoke all on function booking_engine.replace_weekly_hours(jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function booking_engine.replace_weekly_hours(jsonb, jsonb, text) to authenticated;
create function public.replace_weekly_hours(windows jsonb, previous jsonb, expected_timezone text)
returns void language sql security invoker set search_path = '' as $$
  select booking_engine.replace_weekly_hours(windows, previous, expected_timezone);
$$;
revoke all on function public.replace_weekly_hours(jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.replace_weekly_hours(jsonb, jsonb, text) to authenticated;

create function booking_engine.record_time_off(first_day date, last_day date, expected_timezone text)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.businesses := booking_engine.owner_business();
begin
  if b.timezone is distinct from expected_timezone then
    raise exception 'The schedule time zone changed.' using errcode = '40001';
  end if;
  if not isfinite(first_day) or not isfinite(last_day) or
    first_day < (now() at time zone b.timezone)::date or last_day - first_day not between 0 and 365 then
    raise exception 'Invalid time off dates.' using errcode = '22023';
  end if;
  insert into public.availability_exceptions (business_id, local_date, closed)
  select b.id, first_day + n, true from generate_series(0, last_day - first_day) n
  on conflict (business_id, local_date) do update set closed = true, opens = 0, closes = 0;
end;
$$;
revoke all on function booking_engine.record_time_off(date, date, text) from public, anon, authenticated;
grant execute on function booking_engine.record_time_off(date, date, text) to authenticated;
create function public.record_time_off(first_day date, last_day date, expected_timezone text)
returns void language sql security invoker set search_path = '' as $$
  select booking_engine.record_time_off(first_day, last_day, expected_timezone);
$$;
revoke all on function public.record_time_off(date, date, text) from public, anon, authenticated;
grant execute on function public.record_time_off(date, date, text) to authenticated;

notify pgrst, 'reload schema';
