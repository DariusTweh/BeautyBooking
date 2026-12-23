-- Pass F2 pilot controls. The application keeps this disabled until the owner
-- deliberately enables an invitation-only Iowa/Minnesota pilot.
create or replace function public.pilot_booking_status(
  wanted_slug text, cap integer, regions text[]
) returns jsonb language plpgsql security definer set search_path='' as $$
declare business_region text; recent_count integer; allowed_region boolean;
begin
  if cap is null or cap<1 or cap>10000 or regions is null or cardinality(regions)=0 then
    raise exception 'Pilot controls are incomplete.' using errcode='22023';
  end if;
  select b.region into business_region from public.businesses b where b.slug=wanted_slug;
  allowed_region:=business_region is not null and upper(business_region)=any(regions);
  select count(*)::integer into recent_count from public.booking_requests r
    join public.businesses b on b.id=r.business_id
    where r.created_at>=clock_timestamp()-interval '30 days' and upper(b.region)=any(regions);
  return jsonb_build_object('region',coalesce(business_region,''),'allowedRegion',allowed_region,
    'recentCount',recent_count,'withinCap',recent_count<cap);
end $$;
revoke all on function public.pilot_booking_status(text,integer,text[]) from public,anon,authenticated,service_role;
grant execute on function public.pilot_booking_status(text,integer,text[]) to authenticated;
