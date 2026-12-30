alter table favored_legal.deletion_requests
  add column verified_by uuid,
  add column recovery_until timestamptz,
  add column local_minimized_at timestamptz;
alter table favored_legal.deletion_requests drop constraint deletion_requests_status_check;
alter table favored_legal.deletion_requests add constraint deletion_requests_status_check
  check(status in ('open','review','resolved','withdrawn'));

create function favored_legal.deletion_blockers(account uuid) returns jsonb
language sql stable set search_path='' as $$
  with own_bookings as (
    select r.id,r.status from public.booking_requests r where r.customer_id=account
  ), own_groups as (
    select e.id,e.status from group_ops.events e where e.organizer_id=account or exists(
      select from group_ops.guests g where g.event_id=e.id and g.guest_user=account
    ) or exists(select from group_pay.representatives r where r.event_id=e.id and r.actor_id=account)
      or exists(select from group_pay.checkouts k where k.event_id=e.id and k.payer_id=account)
  )
  select jsonb_build_object(
    'active_appointments',exists(select from own_bookings where status in ('requested','awaiting_confirmation','confirmed','in_progress'))
      or exists(select from own_groups where status in ('requested','confirmed')),
    'evidence_holds',exists(select from favored_legal.holds h where h.released_at is null
      and (h.booking_id in (select id from own_bookings) or h.event_id in (select id from own_groups))),
    'open_cases',exists(select from trust_ops.cases c where (c.opened_by=account or c.booking_id in (select id from own_bookings))
      and trust_ops.case_state(c) not in ('resolved','refunded'))
      or exists(select from trust_ops.v1_appeals a join trust_ops.cases c on c.id=a.case_id
        where (c.opened_by=account or c.booking_id in (select id from own_bookings)) and a.decided_at is null)
      or exists(select from platform_ops.finance_reviews f where f.event_id in (select id from own_groups)
        and f.status in ('pending','approved')),
    'outstanding_payment_review',exists(
      select from stripe_sandbox.jobs j join stripe_sandbox.charges c on c.id=j.input->>'charge'
      where c.booking_id in (select id from own_bookings) and j.operation='refund'
        and not exists(select from stripe_sandbox.refunds p where p.job_id=j.id and p.status='succeeded')
    ) or exists(select from group_pay.checkouts k where k.payer_id=account and k.state in ('creating','open','refund_due','review'))
      or exists(select from group_pay.refund_jobs j join group_pay.charges c on c.id=j.charge_id
        join group_pay.checkouts k on k.id=c.checkout_id
        where k.payer_id=account and not exists(select from group_pay.refunds f where f.id=j.provider_id and f.charge_id=j.charge_id and f.status='succeeded')),
    'professional_review',exists(select from public.businesses b where b.owner_id=account)
  )
$$;
revoke all on function favored_legal.deletion_blockers(uuid) from public,anon,authenticated,service_role;

create or replace function public.favored_request_account_deletion() returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  insert into favored_legal.deletion_requests(account_id) values(actor)
    on conflict(account_id) do update set status='open',requested_at=clock_timestamp(),decision=null,
      verified_by=null,recovery_until=null,local_minimized_at=null
      where favored_legal.deletion_requests.status='withdrawn';
  if found then
    insert into trust_ops.audit(actor_id,action,subject) values(actor,'legal.v1.deletion_requested',actor::text);
  end if;
end $$;

create function public.favored_v1_privacy_request(wanted uuid, command text, reason text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); item favored_legal.deletion_requests; blockers jsonb;
begin
  if command in ('own-status','withdraw') then
    if wanted is distinct from actor then raise exception 'Privacy request unavailable.' using errcode='42501'; end if;
  elsif actor=wanted or not trust_ops.has_role(actor,'legal_owner') or coalesce(auth.jwt()->>'aal','')<>'aal2' then
    raise exception 'An independent legal reviewer with multifactor authentication is required.' using errcode='42501';
  end if;

  select * into item from favored_legal.deletion_requests where account_id=wanted for update;
  if item.account_id is null then return null; end if;
  if command='own-status' then
    return jsonb_build_object('status',item.status,'recovery_until',item.recovery_until);
  end if;
  if command='withdraw' then
    if item.status not in ('open','review') or item.local_minimized_at is not null then
      raise exception 'This request requires direct privacy support.' using errcode='22023';
    end if;
    update favored_legal.deletion_requests set status='withdrawn' where account_id=wanted;
    insert into trust_ops.audit(actor_id,action,subject) values(actor,'legal.v1.deletion_withdrawn',wanted::text);
    return jsonb_build_object('status','withdrawn');
  end if;

  blockers:=favored_legal.deletion_blockers(wanted);
  if command='review' then
    return jsonb_build_object('status',item.status,'recovery_until',item.recovery_until,
      'local_minimized_at',item.local_minimized_at,'blockers',blockers);
  end if;
  reason:=trust_ops.check_text(reason,1000);
  if command='confirm-identity' and item.status='open' then
    update favored_legal.deletion_requests set status='review',verified_by=actor,
      recovery_until=clock_timestamp()+make_interval(days=>greatest(30,(select days
        from favored_legal.retention_categories where category='account_recovery')))
      where account_id=wanted;
  elsif command='minimize-preferences' and item.status='review' and item.verified_by is not null
    and item.recovery_until<=clock_timestamp() and item.local_minimized_at is null
    and not exists(select from jsonb_each(blockers) entry where entry.value='true'::jsonb) then
    delete from platform_ops.customer_favorites where customer_id=wanted;
    delete from booking_engine.v1_recovery_preferences where account_id=wanted;
    update platform_ops.notification_preferences set phone_e164=null,visit_followups=false,sms_enabled=false,
      sms_consent_at=null,sms_opted_out_at=clock_timestamp(),updated_at=clock_timestamp() where user_id=wanted;
    update platform_ops.notification_outbox set status='opted_out',last_error='Account privacy request',updated_at=clock_timestamp()
      where recipient=wanted and status in ('queued','failed') and (
        channel='sms' or payload->>'purpose'='slot_recovery' or payload->>'reminder_kind' in ('review','rebooking','rewards')
      );
    update favored_legal.deletion_requests set local_minimized_at=clock_timestamp() where account_id=wanted;
  else
    raise exception 'This privacy request has unmet review or recovery requirements.' using errcode='22023';
  end if;
  insert into trust_ops.audit(actor_id,action,subject,reason) values(actor,'legal.v1.deletion.'||command,wanted::text,reason);
  return jsonb_build_object('recorded',true);
end $$;
revoke all on function public.favored_v1_privacy_request(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_privacy_request(uuid,text,text) to authenticated;

create function public.favored_v1_retention_preview() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); eligible integer;
begin
  if not trust_ops.has_role(actor,'legal_owner') or coalesce(auth.jwt()->>'aal','')<>'aal2' then
    raise exception 'Legal review with multifactor authentication is required.' using errcode='42501';
  end if;
  select count(*) into eligible from favored_legal.reference_retention_preview(100);
  insert into trust_ops.audit(actor_id,action,subject,reason) values(actor,'legal.v1.retention_preview','reference_photos',eligible::text);
  return jsonb_build_object('eligible_batch',eligible);
end $$;
revoke all on function public.favored_v1_retention_preview() from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_retention_preview() to authenticated;
