alter table booking_engine.v1_no_shows
  add column appeal_note text,
  add column appealed_at timestamptz,
  add column appeal_outcome text check (appeal_outcome in ('upheld','reversed')),
  add column appeal_decision text,
  add column appeal_decided_at timestamptz,
  add column appeal_decided_by uuid references auth.users;

create function booking_engine.reliability_recovery_progress(who uuid, restricted_since timestamptz)
returns integer language sql stable set search_path='' as $$
  with cutoff as (
    select greatest(restricted_since,max(decided_at)) as after
    from booking_engine.v1_no_shows where customer_id=who and state='confirmed'
  ), recent as (
    select row_number() over (order by c.reported_at desc,r.id desc) as position,
      c.finalized_at is not null and c.disputed_at is null
      and booking_engine.v1_paid_state(r.id) in ('provider_verified','external','cash')
      and not trust_ops.financial_hold(r.id)
      and not exists(select from trust_ops.cases t where t.booking_id=r.id
        and t.kind='dispute' and t.status<>'resolved') as successful
    from public.booking_requests r join booking_engine.v1_completion c on c.booking_id=r.id cross join cutoff
    where r.customer_id=who and r.status='completed' and c.reported_at>cutoff.after
    order by c.reported_at desc,r.id desc limit 3
  )
  select count(*)::integer from recent where successful
    and position<coalesce((select min(position) from recent where successful is not true),4);
$$;
revoke all on function booking_engine.reliability_recovery_progress(uuid,timestamptz) from public,anon,authenticated,service_role;

create or replace function booking_engine.v1_restore_reliability(who uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare restricted_since timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('v1:no-show:'||who));
  select since into restricted_since from booking_engine.v1_request_only where account_id=who for update;
  if restricted_since is null then return true; end if;
  if restricted_since+interval '30 days'>clock_timestamp() or exists (
    select from booking_engine.v1_no_shows where customer_id=who and
      (state='disputed' or (appealed_at is not null and appeal_decided_at is null))
  ) or booking_engine.reliability_recovery_progress(who,restricted_since)<3 then return false; end if;
  delete from booking_engine.v1_request_only where account_id=who;
  insert into trust_ops.audit(actor_id,action,subject) values(who,'v1.reliability.restored',who::text);
  perform platform_ops.enqueue_notification(who,'email','modification',
    'v1:reliability-restored:'||who||':'||extract(epoch from restricted_since),
    jsonb_build_object('message','Your instant booking access has been restored.'));
  return true;
end $$;

create function public.favored_reliability_status() returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); restricted_since timestamptz;
begin
  perform booking_engine.v1_restore_reliability(actor);
  select since into restricted_since from booking_engine.v1_request_only where account_id=actor;
  return jsonb_build_object('since',restricted_since,'eligible_after',restricted_since+interval '30 days',
    'progress',case when restricted_since is not null then booking_engine.reliability_recovery_progress(actor,restricted_since) end,
    'open_review',exists(select from booking_engine.v1_no_shows where customer_id=actor and
      (state='disputed' or (appealed_at is not null and appeal_decided_at is null))),
    'confirmed_no_shows',(select count(*) from booking_engine.v1_no_shows
      where customer_id=actor and state='confirmed' and decided_at>=clock_timestamp()-interval '90 days'));
end $$;
revoke all on function public.favored_reliability_status() from public,anon,authenticated,service_role;
grant execute on function public.favored_reliability_status() to authenticated;

create function public.favored_no_show_appeal(wanted uuid, command text, note text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=trust_ops.actor();
  incident booking_engine.v1_no_shows;
  reviewer boolean:=trust_ops.has_role(actor,'support') or trust_ops.has_role(actor,'legal_owner');
  restricted_since timestamptz;
begin
  if command='queue' and reviewer then
    return (select coalesce(jsonb_agg(jsonb_build_object('booking_id',n.booking_id,'appealed_at',n.appealed_at)),'[]')
      from (select booking_id,appealed_at from booking_engine.v1_no_shows where appealed_at is not null
        and appeal_decided_at is null order by appealed_at limit 60) n);
  end if;
  perform 1 from public.booking_requests where id=wanted for update;
  select * into incident from booking_engine.v1_no_shows where booking_id=wanted for update;
  if incident.booking_id is null or incident.state<>'confirmed' then
    raise exception 'Confirmed no-show unavailable.' using errcode='42501';
  end if;
  if (command='file' and actor=incident.customer_id) or
     (command in ('uphold','reverse') and reviewer and actor not in (incident.customer_id,incident.stylist_id)) then
    note:=trust_ops.check_text(note,500);
  else
    raise exception 'Authorized participant or independent reviewer required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('v1:no-show:'||incident.customer_id));
  if command='file' then
    if incident.appealed_at is not null then return jsonb_build_object('saved',true); end if;
    update booking_engine.v1_no_shows set appeal_note=note,appealed_at=clock_timestamp() where booking_id=wanted;
  else
    if incident.appealed_at is null or incident.appeal_decided_at is not null then
      raise exception 'Open appeal required.' using errcode='22023';
    end if;
    update booking_engine.v1_no_shows set
      state=case when command='reverse' then 'dismissed' else state end,
      appeal_outcome=case when command='reverse' then 'reversed' else 'upheld' end,
      appeal_decision=note,appeal_decided_at=clock_timestamp(),appeal_decided_by=actor where booking_id=wanted;
    if command='reverse' then
      select since into restricted_since from booking_engine.v1_request_only where account_id=incident.customer_id for update;
      if incident.decided_at between restricted_since-interval '90 days' and restricted_since
        and (select count(*) from booking_engine.v1_no_shows where customer_id=incident.customer_id and state='confirmed'
          and decided_at>=restricted_since-interval '90 days')<2 then
        delete from booking_engine.v1_request_only where account_id=incident.customer_id;
        insert into trust_ops.audit(actor_id,action,subject,reason)
          values(actor,'v1.reliability.appeal_restored',incident.customer_id::text,note);
      end if;
    end if;
    perform platform_ops.enqueue_notification(incident.customer_id,'email','modification','v1:no-show-appeal-decision:'||wanted,
      jsonb_build_object('booking_id',wanted,'message','Your no-show appeal has a decision. Open the appointment to review it.'));
  end if;
  insert into trust_ops.audit(actor_id,action,subject,reason) values(actor,'v1.no-show-appeal.'||command,wanted::text,note);
  return jsonb_build_object('saved',true);
end $$;
revoke all on function public.favored_no_show_appeal(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.favored_no_show_appeal(uuid,text,text) to authenticated;

alter function public.favored_v1_appointment(uuid,text,jsonb) rename to favored_v1_appointment_before_appeal;
revoke all on function public.favored_v1_appointment_before_appeal(uuid,text,jsonb) from public,anon,authenticated,service_role;
create function public.favored_v1_appointment(wanted uuid, command text, payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; evidence jsonb;
begin
  result:=public.favored_v1_appointment_before_appeal(wanted,command,payload);
  if command='read' and jsonb_typeof(result->'incident')='object' then
    evidence:=(result->'incident')-'appeal_decided_by'::text;
    if result->>'reviewer'<>'true' or result->>'stylist'='true' or result->>'customer'='true' then
      evidence:=evidence-'appeal_note';
    end if;
    if result->>'stylist'='true' then evidence:=evidence-'appeal_decision'; end if;
    result:=jsonb_set(result,'{incident}',evidence);
  end if;
  return result;
end $$;
revoke all on function public.favored_v1_appointment(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_appointment(uuid,text,jsonb) to authenticated;
