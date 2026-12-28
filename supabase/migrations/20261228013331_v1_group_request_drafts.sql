create table group_ops.request_drafts (
  id uuid primary key,
  owner_id uuid not null references auth.users on delete cascade,
  business_id uuid not null references public.businesses,
  private_request boolean not null,
  revision integer not null default 1,
  payload jsonb,
  updated_at timestamptz not null default clock_timestamp(),
  submitted_event uuid references group_ops.events,
  check ((submitted_event is null)=(payload is not null)),
  check (payload is null or octet_length(payload::text)<=22000)
);
create unique index one_active_group_draft on group_ops.request_drafts(owner_id,business_id,private_request)
  where submitted_event is null;
alter table group_ops.request_drafts enable row level security;
revoke all on group_ops.request_drafts from public,anon,authenticated,service_role;
alter table group_ops.guests add column sponsorship_intended boolean not null default false;

create function public.group_read_request_draft(profile_slug text, private_link boolean) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',d.id,'revision',d.revision,'payload',d.payload,'submitted',d.submitted_event)
    from group_ops.request_drafts d
    where d.owner_id=booking_engine.actor() and d.private_request=private_link
      and d.business_id=(booking_engine.booking_business(profile_slug,private_link)).id
    order by (submitted_event is null) desc,updated_at desc limit 1;
$$;

create function public.group_write_request_draft(profile_slug text, private_link boolean, operation uuid, expected integer,
  details jsonb, submit boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); business public.businesses; draft group_ops.request_drafts; result jsonb;
begin
  business:=booking_engine.booking_business(profile_slug,private_link);
  if actor is null or business.id is null or operation is null or expected is null or submit is null then
    raise exception 'This group draft is unavailable.' using errcode='42501';
  end if;
  if jsonb_typeof(details) is distinct from 'object' or jsonb_typeof(details->'guests') is distinct from 'array'
    or octet_length(details::text)>22000 then raise exception 'Invalid group draft.' using errcode='22023'; end if;
  if jsonb_array_length(details->'guests')>10 then raise exception 'Group drafts allow ten participants.' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text||business.id::text||private_link::text,0));
  select * into draft from group_ops.request_drafts where id=operation;
  if draft.id is not null then
    if draft.owner_id<>actor or draft.business_id<>business.id or draft.private_request<>private_link then
      raise exception 'This group draft is unavailable.' using errcode='42501'; end if;
    if draft.submitted_event is not null then return jsonb_build_object('id',draft.id,'revision',draft.revision,'submitted',draft.submitted_event); end if;
    if draft.revision<>expected then raise exception 'This draft changed in another tab.' using errcode='40001'; end if;
  elsif expected<>0 or exists(select from group_ops.request_drafts where owner_id=actor and business_id=business.id
      and private_request=private_link and submitted_event is null) then
    raise exception 'Resume the current group draft.' using errcode='40001';
  end if;

  if submit then
    if jsonb_array_length(details->'guests') not between 2 and 10 then
      raise exception 'Enter at least two participant names.' using errcode='22023'; end if;
    result:=group_ops.write('create',details||jsonb_build_object('operation',operation,'slug',profile_slug,'private',private_link));
    update group_ops.guests g set sponsorship_intended=true
      from jsonb_array_elements(details->'guests') with ordinality as item(value,slot)
      where g.event_id=operation and g.position=item.slot and item.value->'sponsor'='true'::jsonb;
    insert into group_ops.request_drafts(id,owner_id,business_id,private_request,payload,submitted_event)
      values(operation,actor,business.id,private_link,null,operation)
      on conflict(id) do update set payload=null,submitted_event=excluded.submitted_event,
        revision=group_ops.request_drafts.revision+1,updated_at=clock_timestamp()
      returning * into draft;
  else
    insert into group_ops.request_drafts(id,owner_id,business_id,private_request,payload)
      values(operation,actor,business.id,private_link,details)
      on conflict(id) do update set payload=excluded.payload,revision=group_ops.request_drafts.revision+1,
        updated_at=clock_timestamp()
      returning * into draft;
  end if;
  return jsonb_build_object('id',draft.id,'revision',draft.revision,'submitted',draft.submitted_event);
end $$;

create function public.group_read_sponsorship_intent(wanted uuid) returns uuid[]
language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(g.id order by g.position),'{}'::uuid[]) from group_ops.guests g
    join group_ops.events e on e.id=g.event_id where e.id=wanted and e.organizer_id=booking_engine.actor() and g.sponsorship_intended;
$$;
revoke execute on function public.group_read_request_draft(text,boolean),public.group_write_request_draft(text,boolean,uuid,integer,jsonb,boolean),
  public.group_read_sponsorship_intent(uuid) from public,anon,service_role;
grant execute on function public.group_read_request_draft(text,boolean),public.group_write_request_draft(text,boolean,uuid,integer,jsonb,boolean),
  public.group_read_sponsorship_intent(uuid) to authenticated;
