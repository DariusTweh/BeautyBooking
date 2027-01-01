-- Retain the original accepted quote and its calendar history. A group
-- reservation can span adjacent appointments, so keep the remainder as ranges.
create or replace function group_pay.direct_place_cancelled() returns trigger
language plpgsql security definer set search_path='' as $$
declare cancelled_span tstzrange; accepted uuid;
begin
  if old.cancellation_requested_at is null and new.cancellation_requested_at is not null then
    select e.accepted_quote,case when i.guest_id is not null
      then tstzrange(i.starts_at,i.ends_at+make_interval(mins=>i.buffer_minutes),'[)') end
      into accepted,cancelled_span
      from group_ops.events e
      join group_ops.quotes q on q.id=e.accepted_quote
      left join group_ops.quote_items i on i.quote_id=q.id and i.guest_id=new.id
      where e.id=new.event_id and q.merchant_account_id is not null;
    if accepted is not null then
      if cancelled_span is not null then
        with released as (
          update group_ops.reservations set status='released'
          where event_id=new.event_id and quote_id=accepted and status='confirmed' and occupied&&cancelled_span
          returning business_id,event_id,quote_id,occupied
        )
        insert into group_ops.reservations(business_id,event_id,quote_id,occupied,status)
        select r.business_id,r.event_id,r.quote_id,remaining.occupied,'confirmed'
        from released r
        cross join lateral unnest(tstzmultirange(r.occupied)-tstzmultirange(cancelled_span)) remaining(occupied);
      end if;
      perform group_pay.invalidate_cancelled_checkouts(new.event_id,new.id);
      perform group_pay.request_direct_refunds(new.event_id,new.id);
      perform group_pay.refresh(new.event_id);
    end if;
  end if;
  return new;
end $$;
