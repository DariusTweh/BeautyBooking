create function group_ops.service_addons(studio uuid, configured jsonb) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'cents',a.price_cents,'minutes',a.duration_minutes)
    order by a.name,a.id),'[]'::jsonb)
  from public.service_add_ons a where a.business_id=studio and (configured->'addonIds') ? a.id::text;
$$;
revoke execute on function group_ops.service_addons(uuid,jsonb) from public,anon,authenticated,service_role;

create or replace function group_ops.services(wanted uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'labor',s.labor_cents,
    'materials',s.materials_cents,'duration',s.duration_minutes,'buffer',s.buffer_minutes,'category',s.menu_details->>'category',
    'size',s.menu_details->>'size','length',s.menu_details->>'length','hair',s.menu_details->>'hair',
    'preparation',s.menu_details->>'preparation','requirements',s.menu_details->>'bookingRestrictions',
    'addOns',group_ops.service_addons(wanted,s.menu_details)) order by s.name,s.id),'[]'::jsonb)
    from public.services s where s.business_id=wanted and s.active;
$$;

create function public.group_save_service_intake(wanted uuid, place uuid, service_id uuid, operation uuid,
  extras uuid[], notes text) returns boolean
language plpgsql security definer set search_path='' as $$
declare service public.services; addons jsonb; picked jsonb; extra_cents integer; extra_minutes integer;
begin
  if extras is null or cardinality(extras)>12 or notes is null or length(notes)>1000 then
    raise exception 'Provide available add-ons and participant notes.' using errcode='22023'; end if;
  if exists(select from group_ops.actions where operation_id=operation and event_id=wanted and guest_id=place
    and actor_id=booking_engine.actor() and command='service_selected') then return true; end if;
  perform group_ops.select_service(wanted,place,service_id,operation);
  select s.* into service from public.services s join group_ops.events e on e.business_id=s.business_id
    where e.id=wanted and s.id=service_id and s.active;
  addons:=group_ops.service_addons(service.business_id,service.menu_details);
  select coalesce(jsonb_agg(value),'[]'::jsonb),coalesce(sum((value->>'cents')::int),0),coalesce(sum((value->>'minutes')::int),0)
    into picked,extra_cents,extra_minutes
    from jsonb_array_elements(addons) where (value->>'id')::uuid=any(extras);
  if jsonb_array_length(picked)<>cardinality(extras) or service.duration_minutes+extra_minutes>720
    or service.labor_cents+extra_cents>9999999 then raise exception 'An add-on is unavailable or does not fit the supported service.' using errcode='22023'; end if;
  update group_ops.guests g set requested_service=g.requested_service||jsonb_build_object(
    'labor',service.labor_cents+extra_cents,'duration',service.duration_minutes+extra_minutes,'addOns',picked,
    'size',service.menu_details->>'size','length',service.menu_details->>'length','hair',service.menu_details->>'hair',
    'preparation',service.menu_details->>'preparation'),private_intake=group_ops.text_input(notes,1000)
    where g.id=place and g.event_id=wanted;
  return true;
end $$;
revoke execute on function public.group_save_service_intake(uuid,uuid,uuid,uuid,uuid[],text) from public,anon,service_role;
grant execute on function public.group_save_service_intake(uuid,uuid,uuid,uuid,uuid[],text) to authenticated;

-- Same authenticated binary-download pattern and 200 KB limit as appointment evidence.
create table group_ops.reference_images (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  guest_id uuid not null unique,
  added_by uuid not null references auth.users,
  mime text not null check(mime in ('image/png','image/jpeg')),
  content bytea not null check(octet_length(content) between 8 and 204800),
  expires_at timestamptz not null,
  foreign key(event_id,guest_id) references group_ops.guests(event_id,id)
);
alter table group_ops.reference_images enable row level security;
revoke all on group_ops.reference_images from public,anon,authenticated,service_role;

create function public.group_write_reference(wanted uuid, place uuid, media text, encoded text) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; bytes bytea;
begin
  select * into e from group_ops.events where id=wanted for update;
  if actor is null or not group_ops.can_consent_paid_amendment(wanted,place,actor) then
    raise exception 'Only this participant or their recorded representative can manage this image.' using errcode='42501';
  end if;
  if media is null and encoded is null then
    delete from group_ops.reference_images where event_id=wanted and guest_id=place;
    return true;
  end if;
  if e.status not in ('requested','confirmed') or media is null or media not in ('image/png','image/jpeg')
    or encoded is null or length(encoded)>273068 then
    raise exception 'Attach a PNG or JPEG up to 200 KB.' using errcode='22023';
  end if;
  bytes:=decode(encoded,'base64');
  if octet_length(bytes) not between 8 and 204800
    or (media='image/png' and substring(bytes from 1 for 8)<>decode('89504e470d0a1a0a','hex'))
    or (media='image/jpeg' and substring(bytes from 1 for 3)<>decode('ffd8ff','hex')) then
    raise exception 'The image type or file does not match.' using errcode='22023';
  end if;
  insert into group_ops.reference_images(event_id,guest_id,added_by,mime,content,expires_at)
    values(wanted,place,actor,media,bytes,greatest(e.proposed_start,clock_timestamp())+interval '30 days')
  on conflict(guest_id) do update set id=excluded.id,added_by=excluded.added_by,mime=excluded.mime,
    content=excluded.content,expires_at=excluded.expires_at;
  return true;
end $$;

create function public.group_reference_options(wanted uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('guest',g.id,'name',g.name,'reference',r.id,
    'canEdit',group_ops.can_consent_paid_amendment(wanted,g.id,booking_engine.actor())) order by g.position),'[]'::jsonb)
  from group_ops.events e join public.businesses b on b.id=e.business_id join group_ops.guests g on g.event_id=e.id
    left join group_ops.reference_images r on r.event_id=e.id and r.guest_id=g.id and r.expires_at>clock_timestamp()
  where e.id=wanted and g.requested and (group_ops.can_consent_paid_amendment(wanted,g.id,booking_engine.actor())
    or (b.owner_id=booking_engine.actor() and r.id is not null));
$$;

create function public.group_read_reference(wanted uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('type',r.mime,'content',encode(r.content,'base64'))
    from group_ops.reference_images r join group_ops.events e on e.id=r.event_id join public.businesses b on b.id=e.business_id
    join group_ops.guests g on g.event_id=r.event_id and g.id=r.guest_id
  where r.id=wanted and r.expires_at>clock_timestamp() and g.requested and e.status<>'cancelled'
    and (b.owner_id=booking_engine.actor() or group_ops.can_consent_paid_amendment(e.id,g.id,booking_engine.actor()));
$$;
revoke execute on function public.group_write_reference(uuid,uuid,text,text),public.group_reference_options(uuid),
  public.group_read_reference(uuid) from public,anon,service_role;
grant execute on function public.group_write_reference(uuid,uuid,text,text),public.group_reference_options(uuid),
  public.group_read_reference(uuid) to authenticated;
