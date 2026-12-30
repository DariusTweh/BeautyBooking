create or replace function group_ops.services(wanted uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'labor',s.labor_cents,
    'materials',s.materials_cents,'duration',s.duration_minutes,'buffer',s.buffer_minutes,'category',s.menu_details->>'category',
    'size',s.menu_details->>'size','length',s.menu_details->>'length','hair',s.menu_details->>'hair',
    'preparation',s.menu_details->>'preparation','requirements',s.menu_details->>'bookingRestrictions',
    'optionGroups',coalesce(s.menu_details->'optionGroups','[]'),
    'addOns',group_ops.service_addons(wanted,s.menu_details)) order by s.name,s.id),'[]'::jsonb)
    from public.services s where s.business_id=wanted and s.active;
$$;


create function public.booking_menu_policy(wanted_slug text, wanted_service uuid, private_link boolean)
returns jsonb
language sql stable security definer set search_path=''
as $$
  select booking_engine.effective_stylist_policy(b.id,s.id)
  from booking_engine.booking_business(wanted_slug,private_link) b
  join public.services s on s.business_id=b.id and s.id=wanted_service and s.active
  where booking_engine.v1_service_available(s.business_id,s.id);
$$;
revoke all on function public.booking_menu_policy(text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.booking_menu_policy(text,uuid,boolean) to anon,authenticated;
