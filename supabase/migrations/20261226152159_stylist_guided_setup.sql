alter table public.services
  add column menu_details jsonb check (
    jsonb_typeof(menu_details) = 'object' and octet_length(menu_details::text) <= 4096
  );
grant insert (menu_details), update (menu_details) on public.services to authenticated;

alter table public.businesses
  add column public_salon_address text check (
    public_salon_address is null or (
      work_location_type is not distinct from 'salon'
      and char_length(btrim(public_salon_address)) between 1 and 300
    )
  );
grant update (public_salon_address) on public.businesses to authenticated;

-- Use the same published-profile RLS as the directory and a separate commercial field.
grant booking_public_reader to postgres;
grant usage, create on schema booking_internal to booking_public_reader;
grant select (public_salon_address) on public.businesses to booking_public_reader;
create view booking_internal.salon_locations with (security_barrier = true) as
  select slug, public_salon_address from public.businesses where public_salon_address is not null;
alter view booking_internal.salon_locations owner to booking_public_reader;
revoke create on schema booking_internal from booking_public_reader;
set role booking_public_reader;
grant select on booking_internal.salon_locations to anon, authenticated;
reset role;
revoke booking_public_reader from postgres;

create function public.public_salon_location(profile_slug text)
returns text language sql stable security invoker set search_path = '' as $$
  select l.public_salon_address from booking_internal.salon_locations l where l.slug = profile_slug;
$$;
revoke execute on function public.public_salon_location(text) from public, anon, authenticated;
grant execute on function public.public_salon_location(text) to anon, authenticated;

-- A mobile pro's old saved studio address cannot be attached to a new quote.
-- Confirmed reschedules can carry forward the exact address already agreed by both parties.
create function booking_engine.guard_mobile_quote_address()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.booking_quotes q
    join public.booking_requests r on r.id = q.request_id
    join public.businesses b on b.id = r.business_id
    where q.id = new.quote_id and b.work_location_type = 'mobile'
      and not (
        r.status = 'confirmed' and exists (
          select 1 from public.bookings confirmed
          join booking_engine.quote_addresses saved on saved.quote_id = confirmed.active_quote_id
          where confirmed.id = r.id and saved.exact_address = new.exact_address
        )
      )
  ) then
    raise exception 'Mobile appointments use the customer’s service location. Arrange it in private booking messages.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function booking_engine.guard_mobile_quote_address() from public, anon, authenticated;
create trigger guard_mobile_quote_address before insert on booking_engine.quote_addresses
  for each row execute function booking_engine.guard_mobile_quote_address();

create function public.stylist_example_slots(wanted_service uuid, local_day date)
returns table (starts_at timestamptz) language sql stable security definer set search_path = '' as $$
  select slot.starts_at
  from public.businesses b
  join public.services s on s.business_id = b.id
  cross join lateral booking_engine.slots(b, local_day, s.duration_minutes, s.buffer_minutes, null) slot
  where b.owner_id = (select auth.uid()) and b.status <> 'suspended' and s.id = wanted_service and s.active
  order by slot.starts_at
  limit 8;
$$;
revoke execute on function public.stylist_example_slots(uuid, date) from public, anon, authenticated;
grant execute on function public.stylist_example_slots(uuid, date) to authenticated;

notify pgrst, 'reload schema';
