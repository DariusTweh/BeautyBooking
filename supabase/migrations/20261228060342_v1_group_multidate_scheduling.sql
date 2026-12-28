-- Independent ranges keep the hours between appointments available to other customers.
alter table group_ops.reservations drop constraint reservations_pkey;
alter table group_ops.reservations add primary key(quote_id,occupied);
drop index group_ops.group_one_hold;
drop index group_ops.group_one_confirmed;
alter table group_ops.reservations add constraint group_one_held_quote
  exclude using gist(event_id with =,quote_id with <>) where(status='held');
alter table group_ops.reservations add constraint group_one_confirmed_quote
  exclude using gist(event_id with =,quote_id with <>) where(status='confirmed');

create function group_ops.group_slot_available(studio uuid, event uuid, zone text, span tstzrange) returns boolean
language sql volatile security definer set search_path='' as $$
  select booking_engine.is_bookable(studio,zone,lower(span))
  and booking_engine.open_ranges(studio,zone,lower(span),upper(span)) @> span
  and not exists(select from group_ops.reservations r where r.business_id=studio and r.event_id<>event and r.occupied&&span
    and (r.status='confirmed' or (r.status='held' and r.expires_at>clock_timestamp())))
  and not exists(select from public.booking_reservations r where r.business_id=studio and r.occupied&&span
    and (r.status='confirmed' or (r.status='held' and r.expires_at>clock_timestamp())))
  and not exists(select from public.manual_appointments a where a.business_id=studio and a.occupied&&span and a.status='scheduled');
$$;
revoke execute on function group_ops.group_slot_available(uuid,uuid,text,tstzrange) from public,anon,authenticated,service_role;

create function public.group_schedule_quote(wanted uuid, operation uuid, expected_revision integer,
  details jsonb, terms text, publish boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; b public.businesses; previous group_ops.actions;
  held uuid; line record; guest group_ops.guests; chosen timestamptz; span tstzrange; day_start timestamptz; day_end timestamptz;
  finish_at timestamptz; schedule jsonb:='[]'::jsonb; busy tstzmultirange:='{}'::tstzmultirange;
  latest_end timestamptz; deadline timestamptz; labor integer:=0; materials integer:=0; active_places integer;
begin
  select b1.* into b from public.businesses b1 join group_ops.events e1 on e1.business_id=b1.id
    where e1.id=wanted for update of b1;
  select * into e from group_ops.events where id=wanted for update;
  if actor is null or b.owner_id is distinct from actor or b.status='suspended' or e.status not in ('requested','confirmed')
    or operation is null or publish is null then raise exception 'Only the stylist can schedule this group.' using errcode='42501'; end if;
  select * into previous from group_ops.actions where operation_id=operation;
  if previous.operation_id is not null then
    if previous.actor_id=actor and previous.event_id=wanted and previous.command='offer_schedule' then
      return jsonb_build_object('id',wanted,'quote',previous.quote_id);
    end if;
    raise exception 'This schedule operation is unavailable.' using errcode='42501';
  end if;
  if e.revision is distinct from expected_revision or e.declined_revision=e.revision
    or exists(select from group_ops.quotes q where q.id=e.accepted_quote and q.starts_at<=clock_timestamp())
    or exists(select from group_pay.checkouts k where k.event_id=wanted and k.state in ('creating','open','captured'))
    or exists(select from group_pay.charges c join group_pay.checkouts k on k.id=c.checkout_id
      where k.event_id=wanted and c.disposition='accepted')
    or exists(select from group_pay.completions where event_id=wanted)
  then raise exception 'This request changed or requires a paid amendment.' using errcode='22023'; end if;
  if jsonb_typeof(details) is distinct from 'array' then raise exception 'Enter a schedule.' using errcode='22023'; end if;
  select count(*) into active_places from group_ops.guests where event_id=wanted and requested;
  if active_places not between 1 and 10 or jsonb_array_length(details)<>active_places or
    (select count(distinct x->>'guest') from jsonb_array_elements(details) x)<>active_places then
    raise exception 'Schedule each active participant once.' using errcode='22023';
  end if;

  -- Assign explicit times first. Suggestions then take the earliest eligible non-overlapping quarter-hour.
  for line in
    select (item->>'guest')::uuid as guest,(item->>'day')::date as day, nullif(item->>'time','') as time,
      coalesce(item->>'occurrence','first') as occurrence, (item->>'duration')::integer as duration,
      (item->>'buffer')::integer as buffer, (item->>'labor')::integer as labor,(item->>'materials')::integer as materials,
      group_ops.text_input(item->>'prep',1000) as prep
    from jsonb_array_elements(details) with ordinality as input(item,position)
    order by (nullif(item->>'time','') is null), position
  loop
    select * into guest from group_ops.guests where event_id=wanted and id=line.guest and requested and service_id is not null;
    if guest.id is null or not coalesce(line.duration between 5 and 720 and line.buffer between 0 and 180
      and line.labor between 0 and 9999999 and line.materials between 0 and 9999999,false)
      or line.day is null or line.day not between (clock_timestamp() at time zone e.timezone)::date
      and (clock_timestamp() at time zone e.timezone)::date+90 or (publish and line.time is null)
    then raise exception 'Select services and valid times for every participant.' using errcode='22023'; end if;
    if line.time is not null then
      chosen:=group_ops.wall_time(line.day::text||'T'||line.time,e.timezone,line.occurrence);
    else
      day_start:=line.day::timestamp at time zone e.timezone;
      day_end:=(line.day+1)::timestamp at time zone e.timezone;
      select tick into chosen from generate_series(day_start,day_end-interval '15 minutes',interval '15 minutes') tick
        cross join lateral (select tstzrange(tick,tick+make_interval(mins=>line.duration+line.buffer),'[)') as range) candidate
        where not (busy && candidate.range) and (e.ready_by is null or tick+make_interval(mins=>line.duration)<=e.ready_by)
          and group_ops.group_slot_available(b.id,wanted,e.timezone,candidate.range)
        order by tick limit 1;
    end if;
    if chosen is null then raise exception 'A participant is unscheduled on the selected day.' using errcode='23P01'; end if;
    finish_at:=chosen+make_interval(mins=>line.duration);
    span:=tstzrange(chosen,finish_at+make_interval(mins=>line.buffer),'[)');
    if busy && span or (e.ready_by is not null and finish_at>e.ready_by)
      or not group_ops.group_slot_available(b.id,wanted,e.timezone,span) then
      raise exception 'A participant overlaps another appointment or falls outside stylist availability.' using errcode='23P01';
    end if;
    busy:=busy+tstzmultirange(span);
    latest_end:=greatest(latest_end,finish_at);
    labor:=labor+line.labor;
    materials:=materials+line.materials;
    schedule:=schedule||jsonb_build_array(jsonb_build_object('guest',guest.id,'name',guest.name,
      'service',guest.requested_service->>'name','startsAt',chosen,'endsAt',finish_at,'duration',line.duration,
      'buffer',line.buffer,'labor',line.labor,'materials',line.materials,'prep',line.prep));
  end loop;
  if not publish then return jsonb_build_object('id',wanted,'schedule',schedule); end if;
  update group_ops.reservations set status='released' where business_id=b.id and status='held' and expires_at<=clock_timestamp();
  perform group_ops.clear_offer(wanted);
  deadline:=least(lower(busy),clock_timestamp()+make_interval(mins=>coalesce(
    (select hold_minutes from public.booking_settings where business_id=b.id),15)));
  insert into group_ops.quotes(event_id,version,request_revision,starts_at,ends_at,occupied_until,ready_by,location_hint,
    terms,labor_cents,materials_cents,expires_at)
    values(wanted,(select coalesce(max(version),0)+1 from group_ops.quotes where event_id=wanted),e.revision,
      lower(busy),latest_end,upper(busy),e.ready_by,e.location_hint,group_ops.text_input(terms,1000,true),
      labor,materials,deadline) returning id into held;
  insert into group_ops.quote_items(event_id,quote_id,guest_id,guest_name,service_name,position,starts_at,ends_at,
    duration_minutes,buffer_minutes,labor_cents,materials_cents,prep)
    select wanted,held,x.guest,x.name,x.service,row_number() over(order by x."startsAt"),x."startsAt",x."endsAt",
      x.duration,x.buffer,x.labor,x.materials,x.prep
    from jsonb_to_recordset(schedule) x(guest uuid,name text,service text,"startsAt" timestamptz,"endsAt" timestamptz,
      duration integer,buffer integer,labor integer,materials integer,prep text);
  insert into group_ops.reservations(business_id,event_id,quote_id,occupied,status,expires_at)
    select b.id,wanted,held,occupied,'held',deadline from unnest(busy) occupied;
  update group_ops.events set offered_quote=held where id=wanted;
  insert into group_ops.actions(operation_id,actor_id,event_id,command,quote_id) values(operation,actor,wanted,'offer_schedule',held);
  return jsonb_build_object('id',wanted,'quote',held);
end $$;
revoke execute on function public.group_schedule_quote(uuid,uuid,integer,jsonb,text,boolean) from public,anon,service_role;
grant execute on function public.group_schedule_quote(uuid,uuid,integer,jsonb,text,boolean) to authenticated;
