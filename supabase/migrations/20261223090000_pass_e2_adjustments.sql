-- Accepted quote revisions and event cancellations create exact-cent refund liabilities.
-- The worker submits only liabilities that have not been transferred or disputed.
alter table group_pay.refund_jobs drop constraint refund_jobs_charge_id_reason_key;
alter table group_pay.refund_jobs add column source_quote uuid references group_ops.quotes;
alter table group_pay.refund_jobs add column guest_id uuid references group_ops.guests;
alter table group_pay.refund_jobs add column phase text check(phase in ('deposit','balance','protection'));
create unique index group_refund_adjustment_line on group_pay.refund_jobs
  (charge_id,coalesce(guest_id,'00000000-0000-0000-0000-000000000000'::uuid),phase,source_quote)
  where source_quote is not null;
create unique index group_refund_expired_once on group_pay.refund_jobs(charge_id) where reason='expired_checkout';

create function group_pay.queue_adjustments(wanted uuid) returns integer language plpgsql security definer set search_path='' as $$
declare e group_ops.events; line record; payment record; target integer; remaining integer; refundable integer; queued integer:=0; why text;
begin
  select * into e from group_ops.events where id=wanted for update;
  if e.id is null or e.accepted_quote is null then return 0; end if;
  why:=case when e.status='cancelled' then 'event_cancelled' else 'approved_adjustment' end;
  for line in select a.guest_id,a.phase,sum(a.cents)::integer as allocated
    from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
    where a.event_id=wanted and c.disposition='accepted'
    group by a.guest_id,a.phase order by a.guest_id nulls first,a.phase loop
    target:=case when e.status='cancelled' then 0 else coalesce((select cents from group_pay.obligations
      where quote_id=e.accepted_quote and guest_id is not distinct from line.guest_id and phase=line.phase),0) end;
    select greatest(line.allocated-target-coalesce(sum(j.cents),0),0)::integer into remaining
      from group_pay.refund_jobs j join group_pay.charges c on c.id=j.charge_id
      join group_pay.checkouts ck on ck.id=c.checkout_id
      where ck.event_id=wanted and j.guest_id is not distinct from line.guest_id and j.phase=line.phase;
    if remaining=0 then continue; end if;
    for payment in select a.charge_id,a.cents,c.refunded_cents,c.disputed_cents,
      coalesce((select sum(j.cents) from group_pay.refund_jobs j where j.charge_id=a.charge_id
        and j.guest_id is not distinct from a.guest_id and j.phase=a.phase),0)::integer as prior,
      exists(select from group_pay.transfers t where t.charge_id=a.charge_id and t.guest_id=a.guest_id and t.provider_id is not null) as transferred
      from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
      where a.event_id=wanted and a.guest_id is not distinct from line.guest_id and a.phase=line.phase
      order by c.recorded_at desc,c.id desc loop
      refundable:=least(remaining,payment.cents-payment.prior);
      if refundable<=0 then continue; end if;
      insert into group_pay.refund_jobs(charge_id,cents,reason,source_quote,guest_id,phase,status)
        values(payment.charge_id,refundable,why,e.accepted_quote,line.guest_id,line.phase,
          case when payment.transferred or payment.disputed_cents>0 or payment.refunded_cents>0 then 'review' else 'queued' end)
        on conflict do nothing;
      remaining:=remaining-refundable;
      queued:=queued+1;
      if remaining=0 then exit; end if;
    end loop;
    if remaining>0 then raise exception 'Adjustment cannot be allocated in exact cents.' using errcode='23514'; end if;
  end loop;
  return queued;
end $$;

create function group_pay.queue_event_adjustments() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.accepted_quote is distinct from old.accepted_quote or (new.status='cancelled' and old.status is distinct from 'cancelled') then
    perform group_pay.queue_adjustments(new.id);
  end if;
  return new;
end $$;
create trigger group_payment_reconcile after update of accepted_quote,status on group_ops.events
for each row execute function group_pay.queue_event_adjustments();

create or replace function group_pay.paid(wanted uuid, place uuid, installment text) returns integer
language sql stable set search_path='' as $$
  select coalesce(sum(a.cents),0)::integer - coalesce((select sum(j.cents)::integer
    from group_pay.refund_jobs j join group_pay.charges c on c.id=j.charge_id
    join group_pay.checkouts ck on ck.id=c.checkout_id join group_pay.refunds r on r.id=j.provider_id
    where ck.event_id=wanted and j.guest_id is not distinct from place and j.phase=installment
      and r.status='succeeded'),0)
  from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
  where a.event_id=wanted and a.guest_id is not distinct from place and a.phase=installment and c.disposition='accepted';
$$;

revoke execute on function group_pay.queue_adjustments(uuid) from public,anon,authenticated,service_role;
grant execute on function group_pay.queue_adjustments(uuid) to beauty_sandbox_worker;
