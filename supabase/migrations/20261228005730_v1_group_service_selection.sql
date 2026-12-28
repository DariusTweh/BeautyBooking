create or replace function group_ops.roster(event_id uuid, business_id uuid, guests jsonb, minimum integer) returns void
language plpgsql set search_path='' as $$
declare line record; item public.services; stored uuid; snapshot jsonb;
begin
  if jsonb_typeof(guests) is distinct from 'array' then raise exception 'Enter the guest roster.' using errcode='22023'; end if;
  if jsonb_array_length(guests) not between minimum and 12 or
     (jsonb_array_length(guests)>10 and not exists(
       select from group_ops.guests old where old.event_id=roster.event_id and old.position>10
     )) then
    raise exception 'Enter a valid number of guests.' using errcode='22023';
  end if;
  if exists(select from jsonb_array_elements(guests) x where coalesce(x->>'id','')<>''
    group by x->>'id' having count(*)>1) then raise exception 'Duplicate guest.' using errcode='22023'; end if;

  update group_ops.guests g set requested=false where g.event_id=roster.event_id and g.requested;
  for line in select x.value as guest,x.ordinality::integer as position from jsonb_array_elements(guests) with ordinality x loop
    select * into item from public.services s where s.id=nullif(line.guest->>'service','')::uuid and s.business_id=roster.business_id and s.active;
    if item.id is null and nullif(line.guest->>'service','') is not null then
      raise exception 'Select a service offered by this business.' using errcode='22023';
    end if;
    snapshot:=case when item.id is null then jsonb_build_object('name','Service not selected','labor',0,
      'materials',0,'duration',0,'buffer',0) else jsonb_build_object('name',item.name,'labor',item.labor_cents,
      'materials',item.materials_cents,'duration',item.duration_minutes,'buffer',item.buffer_minutes) end;
    stored:=nullif(line.guest->>'id','')::uuid;
    if stored is null then
      insert into group_ops.guests(id,event_id,name,service_id,requested_service,position,organizer_intake)
        values(gen_random_uuid(),roster.event_id,group_ops.text_input(line.guest->>'name',80,true),item.id,snapshot,line.position,
          group_ops.text_input(line.guest->>'intake',1000));
    else
      update group_ops.guests g set name=group_ops.text_input(line.guest->>'name',80,true),service_id=item.id,
        requested_service=snapshot,position=line.position,organizer_intake=group_ops.text_input(line.guest->>'intake',1000),
        requested=true,cancellation_requested_at=null where g.id=stored and g.event_id=roster.event_id
        and g.cancellation_requested_at is null
        and (g.guest_user is null or g.name=group_ops.text_input(line.guest->>'name',80,true));
      if not found then raise exception 'This guest was removed, cancelled, or is linked to another name.' using errcode='22023'; end if;
    end if;
  end loop;
end;
$$;

create function group_ops.require_selected_services() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from group_ops.guests g where g.event_id=new.event_id and g.requested and g.service_id is null) then
    raise exception 'All participants need a service before the stylist can quote.' using errcode='22023';
  end if;
  return new;
end $$;
revoke execute on function group_ops.require_selected_services() from public,anon,authenticated,service_role;
create trigger group_require_selected_services before insert on group_ops.quotes
for each row execute function group_ops.require_selected_services();

create function group_ops.select_service(wanted uuid, place uuid, selected uuid, operation uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; service public.services; prior group_ops.actions;
begin
  select event.* into e from group_ops.events event where event.id=wanted;
  perform 1 from public.businesses where id=e.business_id for update;
  select * into e from group_ops.events where id=wanted for update;
  if not exists(select from group_ops.guests g where g.id=place and g.event_id=wanted and g.requested
    and (g.guest_user=actor or (g.guest_user is null and exists(select from group_pay.representatives r
      where r.event_id=wanted and r.guest_id=g.id and r.actor_id=actor)))) then
    raise exception 'This participant’s service is unavailable.' using errcode='42501';
  end if;
  select * into prior from group_ops.actions where operation_id=operation;
  if prior.operation_id is not null then
    if prior.actor_id=actor and prior.event_id=wanted and prior.guest_id=place and prior.command='service_selected' then return true; end if;
    raise exception 'Operation identifier already used.' using errcode='22023';
  end if;
  if e.status<>'requested' or e.accepted_quote is not null or e.proposed_start<=clock_timestamp() then
    raise exception 'This service change requires a revised agreement.' using errcode='22023';
  end if;
  select * into service from public.services where id=selected and business_id=e.business_id and active;
  if service.id is null then raise exception 'Selected service is unavailable.' using errcode='22023'; end if;
  update group_ops.guests set service_id=service.id,requested_service=jsonb_build_object('name',service.name,
      'labor',service.labor_cents,'materials',service.materials_cents,'duration',service.duration_minutes,'buffer',service.buffer_minutes)
    where id=place;
  perform group_ops.clear_offer(wanted);
  update group_ops.events set revision=revision+1 where id=wanted;
  insert into group_ops.actions(operation_id,actor_id,event_id,command,guest_id)
    values(operation,actor,wanted,'service_selected',place);
  return true;
end $$;

create function group_ops.guest_service_menu(wanted uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select group_ops.services(e.business_id) from group_ops.events e
  join group_ops.guests g on g.event_id=e.id
  where e.id=wanted and e.status='requested' and e.accepted_quote is null and g.requested
    and g.guest_user=booking_engine.actor();
$$;

create function public.group_select_service(wanted uuid,place uuid,selected uuid,operation uuid) returns boolean
language sql set search_path='' as $$ select group_ops.select_service(wanted,place,selected,operation) $$;
create function public.group_guest_service_menu(wanted uuid) returns jsonb
language sql stable set search_path='' as $$ select group_ops.guest_service_menu(wanted) $$;
revoke execute on function group_ops.select_service(uuid,uuid,uuid,uuid),group_ops.guest_service_menu(uuid),
  public.group_select_service(uuid,uuid,uuid,uuid),public.group_guest_service_menu(uuid) from public,anon,authenticated,service_role;
grant execute on function group_ops.select_service(uuid,uuid,uuid,uuid),group_ops.guest_service_menu(uuid),
  public.group_select_service(uuid,uuid,uuid,uuid),public.group_guest_service_menu(uuid) to authenticated;
