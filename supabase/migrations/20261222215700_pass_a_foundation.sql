create type public.profile_status as enum ('draft', 'published', 'suspended');
create type public.profile_visibility as enum ('invite_only', 'public', 'marketplace_opt_in');
create type public.booking_mode as enum ('request', 'instant');

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique default auth.uid() references auth.users(id) on delete cascade,
  slug text not null unique check (char_length(slug) between 3 and 64 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 100),
  professional_name text not null check (professional_name = btrim(professional_name) and char_length(professional_name) between 1 and 100),
  city text not null check (char_length(btrim(city)) between 1 and 80),
  region text not null check (char_length(btrim(region)) between 1 and 80),
  timezone text not null,
  bio text not null default '' check (char_length(bio) <= 1200),
  visibility public.profile_visibility not null default 'invite_only',
  status public.profile_status not null default 'draft',
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.business_private_details (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  exact_address text not null default '' check (char_length(exact_address) <= 300)
);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  description text not null default '' check (char_length(description) <= 1200),
  duration_minutes integer not null check (duration_minutes between 5 and 1440),
  labor_cents integer not null check (labor_cents between 0 and 9999999),
  materials_cents integer not null default 0 check (materials_cents between 0 and 9999999),
  currency text not null default 'USD' check (currency = 'USD'),
  active boolean not null default true,
  booking_mode public.booking_mode not null default 'request',
  created_at timestamptz not null default now()
);

create index services_business_id_idx on public.services (business_id);
create index businesses_public_name_idx on public.businesses (lower(name))
  where status = 'published' and visibility in ('public', 'marketplace_opt_in');
create index businesses_public_professional_idx on public.businesses (lower(professional_name))
  where status = 'published' and visibility in ('public', 'marketplace_opt_in');

alter table public.businesses enable row level security;
alter table public.business_private_details enable row level security;
alter table public.services enable row level security;

revoke all on public.businesses, public.business_private_details, public.services from public, anon, authenticated;
grant select on public.businesses, public.business_private_details, public.services to authenticated;
grant insert (slug, name, professional_name, city, region, timezone, bio, visibility) on public.businesses to authenticated;
grant update (slug, name, professional_name, city, region, timezone, bio, visibility, status) on public.businesses to authenticated;
grant insert (business_id, exact_address), update (exact_address) on public.business_private_details to authenticated;
grant insert (business_id, name, description, duration_minutes, labor_cents, materials_cents, active, booking_mode),
  update (name, description, duration_minutes, labor_cents, materials_cents, active, booking_mode), delete
  on public.services to authenticated;

create policy businesses_owner_read on public.businesses for select to authenticated
  using (owner_id = (select auth.uid()));
create policy businesses_owner_create on public.businesses for insert to authenticated
  with check (owner_id = (select auth.uid()) and status = 'draft');
create policy businesses_owner_edit on public.businesses for update to authenticated
  using (owner_id = (select auth.uid()) and status <> 'suspended')
  with check (owner_id = (select auth.uid()) and status in ('draft', 'published'));

create policy details_owner_access on public.business_private_details for all to authenticated
  using (business_id in (select id from public.businesses where owner_id = (select auth.uid())))
  with check (business_id in (select id from public.businesses where owner_id = (select auth.uid())));

create policy services_owner_access on public.services for all to authenticated
  using (business_id in (select id from public.businesses where owner_id = (select auth.uid())))
  with check (business_id in (select id from public.businesses where owner_id = (select auth.uid())));

create schema booking_internal;
revoke all on schema booking_internal from public, anon, authenticated;

create function booking_internal.validate_timezone()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'Invalid IANA time zone' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function booking_internal.validate_timezone() from public, anon, authenticated;
create trigger validate_business_timezone before insert or update of timezone on public.businesses
  for each row execute function booking_internal.validate_timezone();

-- The non-login view owner has only public column grants and row policies.
-- Its views live outside PostgREST schemas. Public RPCs execute as the caller.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'booking_public_reader') then
    create role booking_public_reader nologin noinherit nobypassrls;
  end if;
end;
$$;
grant booking_public_reader to postgres;
grant usage on schema public to booking_public_reader;
grant usage, create on schema booking_internal to booking_public_reader;
grant select (id, slug, name, professional_name, city, region, bio, is_demo) on public.businesses to booking_public_reader;
grant select (id, business_id, name, description, duration_minutes, labor_cents, materials_cents, currency, booking_mode, created_at)
  on public.services to booking_public_reader;

create policy businesses_public_projection on public.businesses for select to booking_public_reader
  using (status = 'published' and visibility in ('public', 'marketplace_opt_in'));
create policy services_public_projection on public.services for select to booking_public_reader
  using (active and business_id in (select id from public.businesses));

create view booking_internal.directory with (security_barrier = true) as
  select id, slug, name, professional_name, city, region, bio, is_demo
  from public.businesses;
alter view booking_internal.directory owner to booking_public_reader;

create view booking_internal.menu with (security_barrier = true) as
  select businesses.slug, services.id, services.name, services.description, services.duration_minutes,
    services.labor_cents, services.materials_cents, services.currency, services.booking_mode, services.created_at
  from public.services join public.businesses on businesses.id = services.business_id;
alter view booking_internal.menu owner to booking_public_reader;

revoke create on schema booking_internal from booking_public_reader;
grant usage on schema booking_internal to anon, authenticated;
set role booking_public_reader;
grant select on booking_internal.directory, booking_internal.menu to anon, authenticated;
reset role;
revoke booking_public_reader from postgres;

create function public.public_profile(profile_slug text)
returns table (slug text, name text, professional_name text, city text, region text, bio text, is_demo boolean)
language sql stable security invoker set search_path = '' as $$
  select d.slug, d.name, d.professional_name, d.city, d.region, d.bio, d.is_demo
  from booking_internal.directory d where d.slug = profile_slug;
$$;

create function public.exact_name_lookup(full_name text)
returns table (slug text, name text, professional_name text, city text, region text, is_demo boolean)
language sql stable security invoker set search_path = '' as $$
  select d.slug, d.name, d.professional_name, d.city, d.region, d.is_demo
  from booking_internal.directory d
  where char_length(btrim(full_name)) between 1 and 100
    and (lower(d.name) = lower(btrim(full_name)) or lower(d.professional_name) = lower(btrim(full_name)))
  order by d.name, d.city, d.slug;
$$;

create function public.public_profile_services(profile_slug text)
returns table (id uuid, name text, description text, duration_minutes integer, labor_cents integer,
  materials_cents integer, currency text, booking_mode public.booking_mode)
language sql stable security invoker set search_path = '' as $$
  select m.id, m.name, m.description, m.duration_minutes, m.labor_cents, m.materials_cents, m.currency, m.booking_mode
  from booking_internal.menu m where m.slug = profile_slug
  order by m.created_at, m.id;
$$;

revoke execute on function public.public_profile(text), public.exact_name_lookup(text), public.public_profile_services(text)
  from public, anon, authenticated;
grant execute on function public.public_profile(text), public.exact_name_lookup(text), public.public_profile_services(text)
  to anon, authenticated;

create function public.set_business_address(for_business uuid, address text)
returns void language sql security invoker set search_path = '' as $$
  insert into public.business_private_details (business_id, exact_address)
  values (for_business, address)
  on conflict (business_id) do update set exact_address = excluded.exact_address;
$$;
revoke execute on function public.set_business_address(uuid, text) from public, anon, authenticated;
grant execute on function public.set_business_address(uuid, text) to authenticated;
