-- Keep no-show status, slot release and the existing refund event atomic.
create function booking_engine.release_confirmed_no_show_slot() returns trigger
language plpgsql security definer set search_path='' as $$
declare incident booking_engine.v1_no_shows; incidents integer;
begin
  update public.booking_reservations set status='released'
  where request_id=new.id and status in ('held','confirmed');
  select * into incident from booking_engine.v1_no_shows where booking_id=new.id and state='confirmed';
  if found then
    select count(*) into incidents from booking_engine.v1_no_shows
    where customer_id=new.customer_id and state='confirmed' and decided_at>=incident.decided_at-interval '90 days';
    perform platform_ops.enqueue_notification(new.customer_id,'email','modification','v1:reliability-notice:'||new.id,
      jsonb_build_object('booking_id',new.id,'message',case when incidents=1 then
        'A no-show was confirmed. A second confirmed no-show within 90 days will require professional approval for future bookings.'
        else 'Future bookings require professional approval. To restore instant booking, complete three consecutive successful appointments and satisfy the minimum 30-day restriction period and review requirements.' end));
  end if;
  return new;
end $$;
revoke all on function booking_engine.release_confirmed_no_show_slot() from public,anon,authenticated,service_role;
create trigger release_confirmed_no_show_slot after update of status on public.booking_requests
for each row when (old.status is distinct from new.status and new.status='no_show')
execute function booking_engine.release_confirmed_no_show_slot();

create or replace function booking_engine.v1_restore_reliability(who uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare restricted_since timestamptz; cutoff timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('v1:no-show:'||who));
  select since into restricted_since from booking_engine.v1_request_only where account_id=who for update;
  if restricted_since is null then return true; end if;
  if restricted_since+interval '30 days'>clock_timestamp() or exists (
    select from booking_engine.v1_no_shows where customer_id=who and state='disputed'
  ) then return false; end if;

  select greatest(restricted_since,max(decided_at)) into cutoff
    from booking_engine.v1_no_shows where customer_id=who and state='confirmed';
  if 3<>(select count(*) filter (where successful) from (
    select c.finalized_at is not null and c.disputed_at is null
      and booking_engine.v1_paid_state(r.id) in ('provider_verified','external','cash')
      and not trust_ops.financial_hold(r.id)
      and not exists(select from trust_ops.cases t
        where t.booking_id=r.id and t.kind='dispute' and t.status<>'resolved') as successful
    from public.booking_requests r join booking_engine.v1_completion c on c.booking_id=r.id
    where r.customer_id=who and r.status='completed' and c.reported_at>cutoff
    order by c.reported_at desc,r.id desc limit 3
  ) recent) then return false; end if;

  delete from booking_engine.v1_request_only where account_id=who;
  insert into trust_ops.audit(actor_id,action,subject) values(who,'v1.reliability.restored',who::text);
  perform platform_ops.enqueue_notification(who,'email','modification',
    'v1:reliability-restored:'||who||':'||extract(epoch from restricted_since),
    jsonb_build_object('message','Your instant booking access has been restored.'));
  return true;
end $$;

alter table booking_engine.v1_arrivals add column customer_confirmed_at timestamptz;
alter function public.favored_v1_appointment(uuid,text,jsonb) rename to favored_v1_appointment_before_arrival_review;
revoke all on function public.favored_v1_appointment_before_arrival_review(uuid,text,jsonb) from public,anon,authenticated,service_role;

create function public.favored_v1_appointment(wanted uuid, command text, payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=trust_ops.actor();
  request public.booking_requests;
  appointment public.bookings;
  terms booking_engine.v1_terms;
  arrival booking_engine.v1_arrivals;
  professional uuid;
  now_at timestamptz:=clock_timestamp();
  result jsonb;
  timely boolean;
  principal integer;
  fee integer;
  retained integer;
begin
  if command='queue' then
    return public.favored_v1_appointment_before_arrival_review(wanted,command,payload);
  end if;
  select * into request from public.booking_requests where id=wanted for update;
  select owner_id into professional from public.businesses where id=request.business_id;
  select * into appointment from public.bookings where id=wanted;
  select * into terms from booking_engine.v1_terms where quote_id=appointment.active_quote_id;
  select * into arrival from booking_engine.v1_arrivals where booking_id=wanted;

  if command='read' then
    result:=public.favored_v1_appointment_before_arrival_review(wanted,command,payload);
    if arrival.booking_id is not null then
      result:=result||jsonb_build_object('arrival_needs_confirmation',
        arrival.account_id<>request.customer_id and arrival.customer_confirmed_at is null);
    end if;
    if actor=request.customer_id and request.status='confirmed' and terms.quote_id is not null
      and not exists(select from stripe_sandbox.charges c where c.booking_id=wanted and c.disposition='accepted'
        and (c.phase='balance' or c.external_refunded>0))
      and not exists(select from platform_ops.reward_settlements d
        where d.booking_id=wanted and d.state in ('captured','settled','review','reversed')) then
      select coalesce(sum(s.deposit),0)::integer,coalesce(sum(s.protection),0)::integer
        into principal,fee
      from stripe_sandbox.charges c join stripe_sandbox.checkouts k on k.id=c.checkout_id
      join stripe_sandbox.snapshots s on s.id=k.snapshot_id
      join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
      where c.booking_id=wanted and k.phase='deposit' and c.disposition='accepted'
        and r.architecture='direct_v1' and c.external_refunded=0;
      timely:=now_at<=terms.deadline;
      retained:=case when timely then 0 else
        booking_engine.v1_forfeiture(terms.disclosed_forfeiture_cents,principal,terms.principal_cents) end;
      result:=result||jsonb_build_object('cancellation_preview',jsonb_build_object(
        'timely',timely,'principal_refund',principal-retained,'fee_refund',case when timely then fee else 0 end,
        'forfeited',retained));
    end if;
    return result;
  end if;

  if command in ('record-arrival','confirm-arrival') then
    if terms.quote_id is null
      or (command='record-arrival' and (actor is distinct from professional
        or request.status not in ('confirmed','in_progress')
        or now_at not between terms.starts_at-interval '30 minutes' and appointment.ends_at))
      or (command='confirm-arrival' and (actor is distinct from request.customer_id or arrival.booking_id is null)) then
      raise exception 'Arrival action unavailable.' using errcode='42501';
    end if;
    if command='record-arrival' then
      insert into booking_engine.v1_arrivals(booking_id,account_id) values(wanted,actor) on conflict do nothing;
    else
      update booking_engine.v1_arrivals set customer_confirmed_at=now_at
      where booking_id=wanted and customer_confirmed_at is null;
    end if;
    if found then
      insert into trust_ops.audit(actor_id,action,subject) values(actor,'v1.'||command,wanted::text);
    end if;
    return jsonb_build_object('saved',true);
  end if;

  if (command='report-no-show' and now_at<=terms.starts_at+make_interval(mins=>terms.arrival_minutes))
    or (command='confirm-no-show' and arrival.booking_id is not null)
    or (command='assess-late' and arrival.account_id<>request.customer_id and arrival.customer_confirmed_at is null) then
    raise exception 'The recorded arrival evidence does not support this action.' using errcode='42501';
  end if;
  return public.favored_v1_appointment_before_arrival_review(wanted,command,payload);
end $$;
revoke all on function public.favored_v1_appointment(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_appointment(uuid,text,jsonb) to authenticated;
