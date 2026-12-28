create table platform_ops.customer_favorites (
  customer_id uuid not null references auth.users on delete cascade,
  business_id uuid not null references public.businesses,
  created_at timestamptz not null default clock_timestamp(),
  primary key(customer_id,business_id)
);
alter table platform_ops.customer_favorites enable row level security;
revoke all on platform_ops.customer_favorites from public,anon,authenticated,service_role;

create function public.set_favorite_stylist(profile_slug text, favorite boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare customer uuid:=booking_engine.actor(); studio uuid;
begin
  select id into studio from public.businesses where slug=profile_slug and status='published' and visibility in ('public','marketplace_opt_in');
  if customer is null or studio is null or favorite is null then raise exception 'This favorite is unavailable.' using errcode='42501'; end if;
  if favorite then
    insert into platform_ops.customer_favorites(customer_id,business_id) values(customer,studio) on conflict do nothing;
  else
    delete from platform_ops.customer_favorites f where f.customer_id=customer and f.business_id=studio;
  end if;
  return favorite;
end $$;

create function public.customer_favorite_stylists() returns table(slug text,name text)
language sql stable security definer set search_path='' as $$
  select b.slug,b.professional_name from platform_ops.customer_favorites f join public.businesses b on b.id=f.business_id
    where f.customer_id=booking_engine.actor() and b.status='published' and b.visibility in ('public','marketplace_opt_in')
    order by f.created_at desc,b.id;
$$;

create function public.customer_rebook_options() returns table(booking uuid,slug text,service uuid,addons uuid[])
language sql stable security definer set search_path='' as $$
  select r.id,b.slug,s.id,coalesce(array(
    select a.id from jsonb_array_elements(q.selected_add_ons) saved
    join public.service_add_ons a on a.id::text=saved->>'id' and a.business_id=b.id
    where (s.menu_details->'addonIds') ? a.id::text),'{}')
  from public.booking_requests r join public.businesses b on b.id=r.business_id
    join public.services s on s.id=r.service_id and s.business_id=b.id and s.active
    join public.bookings a on a.id=r.id join public.booking_quotes q on q.id=a.active_quote_id
  where r.customer_id=booking_engine.actor() and r.status='completed'
    and b.status='published' and b.visibility in ('public','marketplace_opt_in')
  order by a.starts_at desc limit 50;
$$;

revoke execute on function public.set_favorite_stylist(text,boolean),public.customer_favorite_stylists(),public.customer_rebook_options()
from public,anon,authenticated,service_role;
grant execute on function public.set_favorite_stylist(text,boolean),public.customer_favorite_stylists(),public.customer_rebook_options() to authenticated;
