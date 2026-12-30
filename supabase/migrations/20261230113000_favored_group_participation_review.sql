create table group_pay.v1_participation_approvals (
  quote_id uuid not null,
  guest_id uuid not null,
  responsible_id uuid not null references auth.users,
  approved_by uuid not null,
  approved_at timestamptz not null default clock_timestamp(),
  reason text not null check (length(reason) between 1 and 500),
  primary key (quote_id,guest_id,responsible_id),
  foreign key(quote_id,guest_id) references group_ops.quote_items(quote_id,guest_id)
);
alter table group_pay.v1_participation_approvals enable row level security;
revoke all on group_pay.v1_participation_approvals from public,anon,authenticated,service_role;

create function public.favored_v1_group_participation(wanted uuid, place uuid, reason text) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); event group_ops.events; responsible uuid;
begin
  select * into event from group_ops.events where id=wanted for update;
  if event.id is null or group_ops.role_for(event,actor) is distinct from 'stylist'
    or not booking_engine.v1_pilot(event.business_id) or event.status<>'confirmed' then
    raise exception 'Participant approval is unavailable.' using errcode='42501';
  end if;
  select coalesce(g.guest_user,r.actor_id) into responsible
  from group_ops.guests g join group_ops.quote_items item on item.quote_id=event.accepted_quote and item.guest_id=g.id
  left join group_pay.representatives r on r.event_id=g.event_id and r.guest_id=g.id
  where g.event_id=event.id and g.id=place and g.requested and item.starts_at>clock_timestamp();
  if responsible is null or not exists(select from booking_engine.v1_request_only where account_id=responsible)
    or exists(select from booking_engine.v1_customer_blocks b where b.business_id=event.business_id and b.customer_id=responsible) then
    raise exception 'No eligible restricted participant has claimed this place.' using errcode='22023';
  end if;

  insert into group_pay.v1_participation_approvals(quote_id,guest_id,responsible_id,approved_by,reason)
    values(event.accepted_quote,place,responsible,actor,trust_ops.check_text(reason,500)) on conflict do nothing;
  if found then
    insert into trust_ops.audit(actor_id,action,subject) values(actor,'v1.group.participation.approved',place::text);
  end if;
  return true;
end $$;
revoke all on function public.favored_v1_group_participation(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_group_participation(uuid,uuid,text) to authenticated;

create function group_pay.guard_v1_participation() returns trigger
language plpgsql security definer set search_path='' as $$
declare studio uuid;
begin
  select e.business_id into studio from group_ops.quotes q join group_ops.events e on e.id=q.event_id
    where q.id=new.quote_id;
  if not booking_engine.v1_pilot(studio) or exists (
    select from group_pay.quote_consents c where c.quote_id=new.quote_id and c.guest_id=new.guest_id
      and c.actor_id=new.actor_id and c.authority=new.authority
  ) then return new; end if;
  if exists(select from booking_engine.v1_customer_blocks b where b.business_id=studio and b.customer_id=new.actor_id) then
    raise exception 'This professional cannot take new bookings from this account.' using errcode='42501';
  end if;
  if not booking_engine.v1_restore_reliability(new.actor_id) and not exists (
    select from group_pay.v1_participation_approvals a where a.quote_id=new.quote_id and a.guest_id=new.guest_id
      and a.responsible_id=new.actor_id
      and a.approved_at >= (select since from booking_engine.v1_request_only where account_id=new.actor_id)
  ) then
    raise exception 'This participant requires professional approval before accepting the place.' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function group_pay.guard_v1_participation() from public,anon,authenticated,service_role;
create trigger favored_v1_participation_guard before insert on group_pay.quote_consents
  for each row execute function group_pay.guard_v1_participation();
