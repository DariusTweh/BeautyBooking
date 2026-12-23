-- Deposit collection has a short deadline; an individually completed guest's
-- final balance remains payable for seven days after the accepted service end.
create or replace function group_pay.prepare_checkout(wanted uuid, installment text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans; q group_ops.quotes; g group_ops.guests;
  previous group_pay.checkouts; created uuid; item record; due integer; total integer:=0; allowed boolean; cutoff timestamptz;
begin
  if installment not in ('deposit','balance') then raise exception 'Invalid installment.' using errcode='22023'; end if;
  select * into e from group_ops.events where id=wanted for update;
  select * into p from group_pay.plans where quote_id=e.accepted_quote for update;
  select * into q from group_ops.quotes where id=e.accepted_quote;
  cutoff:=case when installment='deposit' then p.deadline else q.ends_at+interval '7 days' end;
  if p.quote_id is null or cutoff<=clock_timestamp() or e.status not in ('confirmed','completed') or
    not ((installment='deposit' and p.state='provisional') or (installment='balance' and p.state='confirmed')) then
    raise exception 'The group payment window is closed.' using errcode='22023';
  end if;
  if not exists(select from stripe_sandbox.sellers s where s.business_id=e.business_id and s.active and s.paused_reason is null) then
    raise exception 'This professional is not ready for sandbox payments.' using errcode='22023';
  end if;
  if actor is distinct from e.organizer_id then
    select * into g from group_ops.guests where event_id=wanted and guest_user=actor;
    if p.mode<>'guests' or g.id is null then raise exception 'Payment access denied.' using errcode='42501'; end if;
  end if;
  select * into previous from group_pay.checkouts where event_id=wanted and quote_id=p.quote_id and payer_id=actor
    and phase=installment and state in ('creating','open') and expires_at>clock_timestamp()
    order by created_at desc limit 1;
  if previous.id is not null then return jsonb_build_object('id',previous.id,'cents',previous.cents,'expiresAt',previous.expires_at); end if;
  insert into group_pay.checkouts(event_id,quote_id,payer_id,phase,cents,expires_at)
    values(wanted,p.quote_id,actor,installment,50,least(cutoff,clock_timestamp()+interval '15 minutes')) returning id into created;
  for item in select * from group_pay.obligations where quote_id=p.quote_id and
    (phase=installment or (installment='deposit' and phase='protection')) order by guest_id nulls first loop
    allowed:=case when item.phase='protection' then actor=e.organizer_id
      when p.mode='organizer' then actor=e.organizer_id
      when actor=e.organizer_id then exists(select from group_pay.coverage c where c.event_id=wanted and c.guest_id=item.guest_id and c.revoked_at is null)
      else item.guest_id=g.id end;
    if not allowed then continue; end if;
    if installment='balance' and item.guest_id is not null and not exists(
      select from group_pay.completions c where c.event_id=wanted and c.guest_id=item.guest_id) then continue; end if;
    due:=greatest(item.cents-group_pay.paid(wanted,item.guest_id,item.phase),0);
    if due>0 then
      insert into group_pay.checkout_lines(checkout_id,guest_id,phase,cents) values(created,item.guest_id,item.phase,due);
      total:=total+due;
    end if;
  end loop;
  if total<50 then raise exception 'No eligible installment of at least 50 cents is due.' using errcode='22023'; end if;
  update group_pay.checkouts set cents=total where id=created;
  return jsonb_build_object('id',created,'cents',total,'expiresAt',(select expires_at from group_pay.checkouts where id=created));
end $$;

create or replace function group_pay.queue_event_adjustments() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.accepted_quote is distinct from old.accepted_quote or (new.status='cancelled' and old.status is distinct from 'cancelled') then
    perform group_pay.queue_adjustments(new.id);
    perform group_pay.refresh(new.id);
  end if;
  return new;
end $$;

create or replace function group_pay.apply_capture(wanted uuid,session text,intent text,charge text,gross integer) returns text
language plpgsql security definer set search_path='' as $$
declare ck group_pay.checkouts; p group_pay.plans; e group_ops.events; q group_ops.quotes; allocation integer;
begin
  select * into ck from group_pay.checkouts where id=wanted for update;
  if ck.id is null or ck.cents<>gross or ck.session_id is distinct from session or ck.state not in ('open','captured','expired','review') then
    raise exception 'Provider capture differs from the frozen checkout.' using errcode='22023';
  end if;
  if exists(select from group_pay.charges where id=charge and (checkout_id<>wanted or cents<>gross or intent_id<>intent)) then
    raise exception 'Conflicting charge identity.' using errcode='22023';
  end if;
  if exists(select from group_pay.charges where id=charge) then return (select disposition from group_pay.charges where id=charge); end if;
  select * into e from group_ops.events where id=ck.event_id for update;
  select * into p from group_pay.plans where quote_id=ck.quote_id for update;
  select * into q from group_ops.quotes where id=ck.quote_id;
  select coalesce(sum(cents),0)::integer into allocation from group_pay.checkout_lines where checkout_id=wanted;
  if allocation<>gross then raise exception 'Checkout lines do not reconcile.' using errcode='22023'; end if;
  if ck.state='expired' or ck.expires_at<=clock_timestamp() or e.accepted_quote is distinct from ck.quote_id or
    not ((ck.phase='deposit' and p.state='provisional' and p.deadline>clock_timestamp()) or
      (ck.phase='balance' and p.state='confirmed' and q.ends_at+interval '7 days'>clock_timestamp())) or
    e.status in ('cancelled','declined') then
    insert into group_pay.charges(id,checkout_id,intent_id,cents,disposition) values(charge,wanted,intent,gross,'refund_due');
    update group_pay.checkouts set state='refund_due' where id=wanted;
    return 'refund_due';
  end if;
  if exists(select from group_pay.checkout_lines l where l.checkout_id=wanted and
    l.cents>greatest((select cents from group_pay.obligations o where o.quote_id=ck.quote_id
      and o.guest_id is not distinct from l.guest_id and o.phase=l.phase)-group_pay.paid(ck.event_id,l.guest_id,l.phase),0)) then
    insert into group_pay.charges(id,checkout_id,intent_id,cents,disposition) values(charge,wanted,intent,gross,'refund_due');
    update group_pay.checkouts set state='refund_due' where id=wanted;
    return 'refund_due';
  end if;
  insert into group_pay.charges(id,checkout_id,intent_id,cents,disposition) values(charge,wanted,intent,gross,'accepted');
  insert into group_pay.allocations(charge_id,event_id,guest_id,phase,payer_id,cents)
    select charge,ck.event_id,guest_id,phase,ck.payer_id,cents from group_pay.checkout_lines where checkout_id=wanted;
  update group_pay.checkouts set state='captured' where id=wanted;
  perform group_pay.refresh(ck.event_id);
  return 'accepted';
end $$;
