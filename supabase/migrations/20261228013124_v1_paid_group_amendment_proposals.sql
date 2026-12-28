-- Keep paid agreements intact while proposed terms and participant consent are recorded.
create table group_ops.paid_amendments (
  id uuid primary key,
  event_id uuid not null references group_ops.events,
  guest_id uuid not null references group_ops.guests,
  original_quote_id uuid not null references group_ops.quotes,
  version integer not null check(version>0),
  original_price integer not null,
  revised_price integer not null check(revised_price between 0 and 9999999),
  original_duration integer not null,
  revised_duration integer not null check(revised_duration between 5 and 720),
  original_start timestamptz not null,
  revised_start timestamptz not null,
  note text not null check(length(note) between 1 and 1000),
  proposed_by uuid not null references auth.users,
  proposed_at timestamptz not null default clock_timestamp(),
  decided_by uuid references auth.users,
  decided_at timestamptz,
  decision text check(decision in ('accepted','declined')),
  unique (original_quote_id,guest_id,version)
);
alter table group_ops.paid_amendments enable row level security;
revoke all on group_ops.paid_amendments from public,anon,authenticated,service_role;
create unique index current_pending_paid_group_amendment on group_ops.paid_amendments(original_quote_id,guest_id)
  where decision is null;

create function group_ops.can_consent_paid_amendment(wanted uuid, place uuid, actor uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select from group_ops.guests g where g.id=place and g.event_id=wanted and g.requested and (
    g.guest_user=actor or (g.guest_user is null and exists(select from group_pay.representatives r
      where r.event_id=wanted and r.guest_id=place and r.actor_id=actor))));
$$;
revoke execute on function group_ops.can_consent_paid_amendment(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function public.group_propose_paid_amendment(wanted uuid, place uuid, operation uuid, cents integer,
  minutes integer, proposed_start text, which_occurrence text, explanation text) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; prior group_ops.quote_items; new_start timestamptz;
  tz text; next_version integer; previous group_ops.paid_amendments;
begin
  select * into e from group_ops.events where id=wanted for update;
  if actor is null or e.status is distinct from 'confirmed' or not exists(
    select from public.businesses where id=e.business_id and owner_id=actor)
    or not exists(select from group_ops.quotes where id=e.accepted_quote and merchant_account_id is not null)
  then raise exception 'A stylist can propose changes for an active paid group.' using errcode='42501'; end if;
  select * into previous from group_ops.paid_amendments where id=operation;
  if previous.id is not null then
    if previous.event_id=wanted and previous.guest_id=place and previous.proposed_by=actor then return previous.id; end if;
    raise exception 'This operation is unavailable.' using errcode='42501';
  end if;
  select i.* into prior from group_ops.quote_items i join group_ops.guests g on g.id=i.guest_id and g.requested
    where i.quote_id=e.accepted_quote and i.guest_id=place and i.starts_at>clock_timestamp();
  if prior.guest_id is null or group_pay.paid(wanted,place,'deposit')<=0
    or exists(select from group_pay.completions where event_id=wanted and guest_id=place)
  then raise exception 'The place needs an active paid agreement.' using errcode='42501'; end if;
  if cents is null or minutes is null or explanation is null or char_length(btrim(explanation)) not between 1 and 1000
    or proposed_start is null or which_occurrence is null or which_occurrence not in ('first','second')
  then raise exception 'Enter the proposed price, duration, start and reason.' using errcode='22023'; end if;
  select timezone into tz from public.businesses where id=e.business_id;
  new_start:=group_ops.wall_time(proposed_start, tz, which_occurrence);
  if new_start<=clock_timestamp() or (new_start=prior.starts_at and cents=prior.labor_cents+prior.materials_cents
    and minutes=prior.duration_minutes) then raise exception 'Enter future terms that change the agreement.' using errcode='22023'; end if;
  select coalesce(max(version),0)+1 into next_version from group_ops.paid_amendments
    where original_quote_id=e.accepted_quote and guest_id=place;
  insert into group_ops.paid_amendments(id,event_id,guest_id,original_quote_id,version,
    original_price,revised_price,original_duration,revised_duration,original_start,revised_start,note,proposed_by)
    values(operation,wanted,place,e.accepted_quote,next_version,prior.labor_cents+prior.materials_cents,cents,
      prior.duration_minutes,minutes,prior.starts_at,new_start,btrim(explanation),actor);
  return operation;
end $$;

create function public.group_decide_paid_amendment(wanted uuid, proposal uuid, accept boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; a group_ops.paid_amendments; choice text;
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into a from group_ops.paid_amendments where id=proposal and event_id=wanted for update;
  if actor is null or accept is null or a.id is null or e.status is distinct from 'confirmed'
    or e.accepted_quote is distinct from a.original_quote_id or a.original_start<=clock_timestamp() or a.revised_start<=clock_timestamp()
    or not group_ops.can_consent_paid_amendment(wanted,a.guest_id,actor)
  then raise exception 'The affected participant or recorded representative must review.' using errcode='42501'; end if;
  choice:=case when accept then 'accepted' else 'declined' end;
  if a.decision=choice and a.decided_by=actor then return true; end if;
  if a.decision is not null then raise exception 'This proposal has already been decided.' using errcode='22023'; end if;
  update group_ops.paid_amendments set decision=choice,decided_by=actor,decided_at=clock_timestamp() where id=proposal;
  return true;
end $$;

create function public.group_read_paid_amendments(wanted uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'guest',a.guest_id,'version',a.version,'oldPrice',a.original_price,
    'newPrice',a.revised_price,'oldMinutes',a.original_duration,'newMinutes',a.revised_duration,
    'oldStart',a.original_start,'newStart',a.revised_start,'reason',a.note,'proposedAt',a.proposed_at,
    'decision',a.decision,'decidedAt',a.decided_at,'mayDecide',a.decision is null and e.status='confirmed'
      and e.accepted_quote=a.original_quote_id and least(a.original_start,a.revised_start)>clock_timestamp()
      and group_ops.can_consent_paid_amendment(wanted,a.guest_id,booking_engine.actor()))
    order by a.version desc),'[]'::jsonb)
  from group_ops.paid_amendments a join group_ops.events e on e.id=a.event_id join public.businesses b on b.id=e.business_id
  join group_ops.guests g on g.id=a.guest_id
  where a.event_id=wanted and (b.owner_id=booking_engine.actor() or g.guest_user=booking_engine.actor()
    or group_ops.can_consent_paid_amendment(wanted,a.guest_id,booking_engine.actor()));
$$;
revoke execute on function public.group_propose_paid_amendment(uuid,uuid,uuid,integer,integer,text,text,text),
  public.group_decide_paid_amendment(uuid,uuid,boolean),public.group_read_paid_amendments(uuid) from public,anon,service_role;
grant execute on function public.group_propose_paid_amendment(uuid,uuid,uuid,integer,integer,text,text,text),
  public.group_decide_paid_amendment(uuid,uuid,boolean),public.group_read_paid_amendments(uuid) to authenticated;
