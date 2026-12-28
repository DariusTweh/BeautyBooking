-- The public command always uses the database clock. The explicit instant is
-- private so loopback fixture tests can exercise the same lifecycle checks.
create function group_pay.complete_place_at(wanted uuid, place uuid, completed_at timestamptz) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e group_ops.events; p group_pay.plans; actor uuid:=booking_engine.actor(); item group_ops.quote_items; direct boolean;
begin
  select * into e from group_ops.events where id=wanted for update;
  if not exists(select from public.businesses where id=e.business_id and owner_id=actor) then
    raise exception 'This place cannot be marked complete.' using errcode='42501';
  end if;
  if exists(select from group_pay.completions c where c.event_id=wanted and c.guest_id=place) then
    return jsonb_build_object('completed',true);
  end if;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  select * into item from group_ops.quote_items where quote_id=e.accepted_quote and guest_id=place;
  select merchant_account_id is not null into direct from group_ops.quotes where id=e.accepted_quote;
  if p.state is distinct from 'confirmed' or item.guest_id is null or completed_at is null or
      item.ends_at>completed_at or e.status<>'confirmed' or (direct and not exists(
        select from group_ops.guests g where g.id=place and g.event_id=wanted and g.requested
      )) then
    raise exception 'This place cannot be marked complete.' using errcode='42501';
  end if;
  insert into group_pay.completions(event_id,guest_id,quote_id,actor_id,completed_at)
    values(wanted,place,p.quote_id,actor,completed_at) on conflict(event_id,guest_id) do nothing;
  if direct and not exists(
    select from group_ops.quote_items i join group_ops.guests g on g.id=i.guest_id and g.requested
    where i.quote_id=p.quote_id and not exists(
      select from group_pay.completions c where c.event_id=wanted and c.guest_id=i.guest_id
    )
  ) then
    perform group_ops.clear_offer(wanted);
    update group_ops.events set status='completed',completed_at=complete_place_at.completed_at where id=wanted;
  end if;
  return jsonb_build_object('completed',true);
end $$;
revoke execute on function group_pay.complete_place_at(uuid,uuid,timestamptz) from public,anon,authenticated,service_role,beauty_sandbox_worker;

create or replace function group_pay.complete_place(wanted uuid, place uuid) returns jsonb
language sql security definer set search_path='' as $$
  select group_pay.complete_place_at(wanted,place,clock_timestamp());
$$;
