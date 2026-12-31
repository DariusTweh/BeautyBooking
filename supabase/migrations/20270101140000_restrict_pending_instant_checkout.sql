-- Invalidate pending instant Checkout attempts when request-only starts. A
-- paid provider event that arrives after this cutoff follows late-capture
-- reconciliation. Confirmed appointments and sent appointment requests persist.
create function booking_engine.expire_restricted_instant_checkouts() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update stripe_sandbox.checkouts c set expires_at=least(c.expires_at,clock_timestamp())
  from stripe_sandbox.snapshots s join public.booking_requests r on r.id=s.booking_id
  where c.snapshot_id=s.id and r.customer_id=new.account_id and r.instant_checkout
    and r.status='awaiting_confirmation' and c.phase='deposit' and c.status in ('creating','open');
  return new;
end $$;

-- A studio block applies to new group participation even when the studio is
-- outside the service-verification pilot. Preserve existing claimed places.
create function group_ops.guard_blocked_guest_claim() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.guest_user is not null and exists(
    select from group_ops.events e join booking_engine.v1_customer_blocks b on b.business_id=e.business_id
    where e.id=new.event_id and b.customer_id=new.guest_user
  ) then
    raise exception 'This professional cannot take new bookings from this account.' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function group_ops.guard_blocked_guest_claim() from public,anon,authenticated,service_role;
create trigger guard_blocked_guest_insert before insert on group_ops.guests
for each row execute function group_ops.guard_blocked_guest_claim();
create trigger guard_blocked_guest_update before update of guest_user on group_ops.guests
for each row when (old.guest_user is distinct from new.guest_user) execute function group_ops.guard_blocked_guest_claim();

create or replace function group_pay.guard_v1_participation() returns trigger
language plpgsql security definer set search_path='' as $$
declare studio uuid;
begin
  select e.business_id into studio from group_ops.quotes q join group_ops.events e on e.id=q.event_id
  where q.id=new.quote_id;
  if exists(select from group_pay.quote_consents c where c.quote_id=new.quote_id and c.guest_id=new.guest_id
    and c.actor_id=new.actor_id and c.authority=new.authority) then return new; end if;
  if exists(select from booking_engine.v1_customer_blocks b where b.business_id=studio and b.customer_id=new.actor_id) then
    raise exception 'This professional cannot take new bookings from this account.' using errcode='42501';
  end if;
  if booking_engine.v1_pilot(studio) and not booking_engine.v1_restore_reliability(new.actor_id) and not exists (
    select from group_pay.v1_participation_approvals a where a.quote_id=new.quote_id and a.guest_id=new.guest_id
      and a.responsible_id=new.actor_id
      and a.approved_at >= (select since from booking_engine.v1_request_only where account_id=new.actor_id)
  ) then
    raise exception 'This participant requires professional approval before accepting the place.' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function booking_engine.expire_restricted_instant_checkouts() from public,anon,authenticated,service_role;
create trigger expire_restricted_instant_checkouts after insert on booking_engine.v1_request_only
for each row execute function booking_engine.expire_restricted_instant_checkouts();

create or replace function stripe_sandbox.prepare_checkout(actor uuid, wanted uuid, wanted_quote uuid, installment text, merchant text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if installment='deposit' and exists(select from public.booking_requests r where r.id=wanted
    and r.customer_id=actor and r.instant_checkout and r.status='awaiting_confirmation')
    and not booking_engine.v1_restore_reliability(actor) then
    raise exception 'Your account can request appointments for professional approval.' using errcode='42501';
  end if;
  if installment='balance' and merchant is not null and booking_engine.individual_invoice(wanted) is not null then
    raise exception 'Review the current invoice before opening Checkout.' using errcode='22023';
  end if;
  return stripe_sandbox.prepare_checkout_before_invoice(actor,wanted,wanted_quote,installment,merchant);
end $$;
