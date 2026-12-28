create or replace function group_pay.refresh(wanted uuid) returns void
language plpgsql security definer set search_path='' as $$
declare p group_pay.plans; missing integer; direct boolean;
begin
  select * into p from group_pay.plans where event_id=wanted and state in ('provisional','confirmed','review')
    order by created_at desc limit 1 for update;
  if p.quote_id is null then return; end if;
  select merchant_account_id is not null into direct from group_ops.quotes where id=p.quote_id;
  if direct and not exists(select from group_ops.guests where event_id=wanted and requested) then return; end if;
  select count(*) into missing from group_pay.obligations o where o.quote_id=p.quote_id and o.phase in ('deposit','protection')
    and (not direct or exists(select from group_ops.guests g where g.id=o.guest_id and g.requested))
    and (o.cents>group_pay.paid(p.event_id,o.guest_id,o.phase)
      or o.booking_fee_cents>group_pay.fee_paid(p.event_id,o.guest_id));
  if missing=0 then update group_pay.plans set state='confirmed' where quote_id=p.quote_id and state='provisional'; end if;
end $$;

create function group_pay.invalidate_cancelled_checkouts(wanted uuid, place uuid) returns void
language sql security definer set search_path='' as $$
  update group_pay.checkouts k set expires_at=least(k.expires_at,clock_timestamp())
  from group_ops.quotes q where k.event_id=wanted and k.quote_id=q.id and q.merchant_account_id is not null
    and k.state in ('creating','open') and (place is null or exists(select from group_pay.checkout_lines l
      where l.checkout_id=k.id and l.guest_id=place));
$$;
revoke execute on function group_pay.invalidate_cancelled_checkouts(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function group_pay.direct_place_cancelled() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.cancellation_requested_at is null and new.cancellation_requested_at is not null
    and exists(select from group_ops.events e join group_ops.quotes q on q.id=e.accepted_quote
      where e.id=new.event_id and q.merchant_account_id is not null) then
    perform group_pay.invalidate_cancelled_checkouts(new.event_id,new.id);
    perform group_pay.request_direct_refunds(new.event_id,new.id);
    perform group_pay.refresh(new.event_id);
  end if;
  return new;
end $$;

create or replace function group_pay.queue_event_adjustments() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.accepted_quote is distinct from old.accepted_quote or (new.status='cancelled' and old.status is distinct from 'cancelled') then
    if exists(select from group_ops.quotes q where q.id=new.accepted_quote and q.merchant_account_id is not null) then
      if new.status='cancelled' then
        perform group_pay.invalidate_cancelled_checkouts(new.id,null);
        perform group_pay.request_direct_refunds(new.id,null);
      end if;
    else
      perform group_pay.queue_adjustments(new.id);
      perform group_pay.refresh(new.id);
    end if;
  end if;
  return new;
end $$;
