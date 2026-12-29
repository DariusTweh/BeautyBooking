create table trust_ops.v1_dispute_details (
  case_id uuid primary key references trust_ops.cases,
  topic text not null check(topic in ('professional_cancellation','professional_no_show','customer_no_show','incorrect_late_fee',
    'unauthorized_charge','duplicate_payment','service_not_delivered','material_service_mismatch','ordinary_quality',
    'fraud','safety','payment_discrepancy','refund_discrepancy')),
  professional_response_by timestamptz,
  submitted_at timestamptz not null default clock_timestamp()
);
alter table trust_ops.v1_dispute_details enable row level security;
revoke all on trust_ops.v1_dispute_details from public,anon,authenticated,service_role;

create table trust_ops.v1_appeals (
  id uuid primary key,
  case_id uuid not null unique references trust_ops.cases,
  appealed_by uuid not null,
  submitted_at timestamptz not null default clock_timestamp(),
  reason text not null,
  within_target boolean not null,
  decision text,
  decided_by uuid,
  decided_at timestamptz
);
alter table trust_ops.v1_appeals enable row level security;
revoke all on trust_ops.v1_appeals from public,anon,authenticated,service_role;

create function public.favored_v1_dispute(command text, wanted uuid, payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); item trust_ops.cases; details trust_ops.v1_dispute_details;
  operation uuid; category text:=payload->>'category'; case_kind text; note text; resolution timestamptz;
begin
  if command='submit' then
    if trust_ops.participant(wanted,actor) is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
    operation:=(payload->>'operation')::uuid;
    note:=trust_ops.check_text(payload->>'note',2000);
    case_kind:=case category
      when 'safety' then 'safety' when 'fraud' then 'safety'
      when 'refund_discrepancy' then 'refund'
      when 'professional_cancellation' then 'refund' when 'professional_no_show' then 'refund'
      else 'dispute' end;
    perform trust_ops.money_lock(wanted);
    select c.* into item from trust_ops.cases c where c.booking_id=wanted and c.kind=case_kind
      and c.status<>'resolved' and (c.opened_by=actor or trust_ops.can_read_case(c,actor))
      order by c.created_at desc limit 1;
    if item.id is null then
      perform trust_ops.write('report',jsonb_build_object('target',wanted,'operation',operation,'kind',case_kind,'body',note));
      select * into item from trust_ops.cases where id=operation and booking_id=wanted and opened_by=actor;
      if item.id is null then raise exception 'Request unavailable.' using errcode='42501'; end if;
    elsif not exists(select from trust_ops.case_events e where e.id=operation and e.case_id=item.id) then
      perform trust_ops.write('case_evidence',jsonb_build_object('target',item.id,'operation',operation,'body',note));
    end if;
    insert into trust_ops.v1_dispute_details(case_id,topic,professional_response_by)
      values(item.id,category,case when category='ordinary_quality' then clock_timestamp()+interval '48 hours' end)
      on conflict(case_id) do nothing;
    return jsonb_build_object('id',item.id);
  end if;

  select * into item from trust_ops.cases where id=wanted for update;
  if item.id is null or (not trust_ops.can_read_case(item,actor) and
    not trust_ops.has_role(actor,case when trust_ops.case_is_financial(item.kind) then 'finance' else 'support' end)) then
    raise exception 'Case unavailable.' using errcode='42501';
  end if;
  if command='read' then
    select * into details from trust_ops.v1_dispute_details where case_id=item.id;
    return jsonb_build_object('topic',details.topic,'professional_response_by',details.professional_response_by,
      'appeal',(select to_jsonb(a)-'appealed_by'-'decided_by' from trust_ops.v1_appeals a where a.case_id=item.id));
  end if;
  note:=trust_ops.check_text(payload->>'note',2000);
  if command='appeal' and trust_ops.can_read_case(item,actor) and
      (item.status='resolved' or trust_ops.case_state(item)='refunded') then
    select max(created_at) into resolution from trust_ops.case_events where case_id=item.id and actor_role in ('support','finance');
    insert into trust_ops.v1_appeals(id,case_id,appealed_by,reason,within_target)
      values(gen_random_uuid(),item.id,actor,note,coalesce(clock_timestamp()<=resolution+interval '7 days',false))
      on conflict(case_id) do nothing;
  elsif command='decide-appeal' and not trust_ops.can_read_case(item,actor) then
    update trust_ops.v1_appeals set decision=note,decided_by=actor,decided_at=clock_timestamp()
      where case_id=item.id and decided_at is null;
    if not found then raise exception 'There is no open appeal.' using errcode='22023'; end if;
  else
    raise exception 'This case action is unavailable.' using errcode='42501';
  end if;
  insert into trust_ops.audit(actor_id,action,subject) values(actor,'v1.case.'||command,item.id::text);
  return jsonb_build_object('id',item.id);
end $$;
revoke all on function public.favored_v1_dispute(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_dispute(text,uuid,jsonb) to authenticated;

create function platform_ops.queue_v1_credential_reminders() returns integer
language plpgsql security definer set search_path='' as $$
declare entry record; days integer; added integer:=0; notice uuid;
begin
  for entry in
    select reviews.id,b.owner_id,b.id as business_id,s.name,reviews.expires_at
    from (
      select distinct on(r.service_id) r.* from booking_engine.v1_service_reviews r
      order by r.service_id,r.reviewed_at desc,r.id desc
    ) reviews join public.businesses b on b.id=reviews.business_id
    join public.services s on s.id=reviews.service_id
    where reviews.status in ('license_verified','registration_verified','exemption_documented')
      and s.active and b.status<>'suspended'
      and reviews.service_snapshot=booking_engine.v1_service_scope(s,b) and reviews.expires_at>clock_timestamp()
      and reviews.expires_at<=clock_timestamp()+interval '30 days'
  loop
    days:=case when entry.expires_at<=clock_timestamp()+interval '7 days' then 7
      when entry.expires_at<=clock_timestamp()+interval '14 days' then 14 else 30 end;
    notice:=platform_ops.enqueue_notification(entry.owner_id,'email','modification','v1:credential:'||entry.id||':'||days,
      jsonb_build_object('purpose','credential_expiration','service_name',entry.name,'expires_at',entry.expires_at,
        'review_id',entry.id,'business_id',entry.business_id));
    if notice is not null then added:=added+1; end if;
  end loop;
  return added;
end $$;
revoke all on function platform_ops.queue_v1_credential_reminders() from public,anon,authenticated,service_role;
grant execute on function platform_ops.queue_v1_credential_reminders() to beauty_notification_worker;

create function platform_ops.v1_credential_send_allowed(wanted uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare allowed boolean;
begin
  select exists(select from platform_ops.notification_outbox o
    join booking_engine.v1_service_reviews r on r.id::text=o.payload->>'review_id'
    join public.services s on s.id=r.service_id join public.businesses b on b.id=r.business_id
    where o.id=wanted and o.payload->>'purpose'='credential_expiration' and r.expires_at>clock_timestamp()
      and r.service_snapshot=booking_engine.v1_service_scope(s,b) and o.recipient=b.owner_id and s.active and b.status<>'suspended'
      and (select v.id from booking_engine.v1_service_reviews v where v.service_id=r.service_id order by v.reviewed_at desc,v.id desc limit 1)=r.id)
    into allowed;
  if not allowed then
    update platform_ops.notification_outbox set status='opted_out',last_error='Credential review is no longer current',updated_at=clock_timestamp()
      where id=wanted and status='sending';
  end if;
  return allowed;
end $$;
revoke all on function platform_ops.v1_credential_send_allowed(uuid) from public,anon,authenticated,service_role;
grant execute on function platform_ops.v1_credential_send_allowed(uuid) to beauty_notification_worker;
