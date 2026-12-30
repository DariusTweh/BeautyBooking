create or replace function booking_engine.priced_options(s public.services, wanted uuid[])
returns table(cents integer, minutes integer, snapshot jsonb)
language plpgsql stable set search_path='' as $$
begin
  if wanted is null or cardinality(wanted)>12 then
    raise exception 'Select available add-ons.' using errcode='22023';
  end if;
  if exists (
    select from jsonb_array_elements(coalesce(s.menu_details->'optionGroups','[]')) as g(group_data)
    cross join lateral (
      select count(*) as selected from unnest(wanted) as selection(id)
      where (g.group_data->'ids') ? selection.id::text
    ) counts
    where counts.selected not between (g.group_data->>'min')::integer and (g.group_data->>'max')::integer
  ) then
    raise exception 'Choose the permitted number of options in each group.' using errcode='22023';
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

create or replace function public.group_save_service_intake(wanted uuid, place uuid, service_id uuid, operation uuid,
  extras uuid[], notes text) returns boolean
language plpgsql security definer set search_path='' as $$
declare service public.services; picked jsonb; extra_cents integer; extra_minutes integer;
begin
  if extras is null or cardinality(extras)>12 or notes is null or length(notes)>1000 then
    raise exception 'Provide available add-ons and participant notes.' using errcode='22023'; end if;
  if exists(select from group_ops.actions where operation_id=operation and event_id=wanted and guest_id=place
    and actor_id=booking_engine.actor() and command='service_selected') then return true; end if;
  perform group_ops.select_service(wanted,place,service_id,operation);
  select s.* into service from public.services s join group_ops.events e on e.business_id=s.business_id
    where e.id=wanted and s.id=service_id and s.active;
  select snapshot,cents,minutes into picked,extra_cents,extra_minutes
  from booking_engine.priced_options(service,extras);
  if service.duration_minutes+extra_minutes>720 then
    raise exception 'The selected options exceed the group service duration limit.' using errcode='22023';
  end if;
  update group_ops.guests g set requested_service=g.requested_service||jsonb_build_object(
    'labor',service.labor_cents+extra_cents,'duration',service.duration_minutes+extra_minutes,'addOns',picked,
    'size',service.menu_details->>'size','length',service.menu_details->>'length','hair',service.menu_details->>'hair',
    'preparation',service.menu_details->>'preparation'),private_intake=group_ops.text_input(notes,1000)
    where g.id=place and g.event_id=wanted;
  return true;
end $$;

create function public.booking_menu_option_groups(wanted_slug text, wanted_service uuid, private_link boolean)
returns jsonb
language sql stable security definer set search_path=''
as $$
  select coalesce(s.menu_details->'optionGroups','[]')
  from booking_engine.booking_business(wanted_slug,private_link) b
  join public.services s on s.business_id=b.id and s.id=wanted_service and s.active
  where booking_engine.v1_service_available(s.business_id,s.id);
$$;
revoke all on function public.booking_menu_option_groups(text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.booking_menu_option_groups(text,uuid,boolean) to anon,authenticated;
