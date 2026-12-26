-- Search only the published businesses that opted in to directory browsing.
grant select (visibility) on public.businesses to booking_public_reader;
grant booking_public_reader to postgres;
grant create on schema booking_internal to booking_public_reader;
set role booking_public_reader;

create view booking_internal.marketplace_directory with (security_barrier = true) as
select id, slug, name, professional_name, city, region
from public.businesses
where visibility = 'marketplace_opt_in' and not is_demo;

grant select on booking_internal.marketplace_directory to anon, authenticated;
reset role;
revoke create on schema booking_internal from booking_public_reader;
revoke booking_public_reader from postgres;

create function public.search_marketplace_directory(search_name text, search_service text, search_location text)
returns table (slug text, name text, professional_name text, city text, region text, is_demo boolean)
language sql stable security invoker set search_path = '' as $$
  select d.slug, d.name, d.professional_name, d.city, d.region, false
  from booking_internal.marketplace_directory d
  where char_length(search_name) <= 100 and char_length(search_service) <= 100 and char_length(search_location) <= 100
    and strpos(lower(d.name || ' ' || d.professional_name), lower(btrim(search_name))) > 0
    and strpos(lower(d.city || ' ' || d.region), lower(btrim(search_location))) > 0
    and exists (
      select 1 from booking_internal.menu m
      where m.slug = d.slug and strpos(lower(m.name || ' ' || m.description), lower(btrim(search_service))) > 0
    )
  order by d.name, d.slug
  limit 48;
$$;
revoke execute on function public.search_marketplace_directory(text, text, text) from public;
grant execute on function public.search_marketplace_directory(text, text, text) to anon, authenticated;
