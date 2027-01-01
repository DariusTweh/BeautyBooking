create table booking_engine.release_financial_decisions (
  id uuid primary key,
  booking_id uuid not null references booking_engine.v1_cancellations,
  case_id uuid not null references trust_ops.cases,
  actor_id uuid not null,
  kind text not null check (kind in ('voluntary_recovery','financially_invalidated','reliability_only')),
  explanation text not null,
  previous_obligations jsonb not null,
  additional_principal integer not null check(additional_principal>=0),
  additional_fee integer not null check(additional_fee>=0),
  recorded_at timestamptz not null default clock_timestamp()
);
create unique index one_no_show_financial_disposition on booking_engine.release_financial_decisions(booking_id)
  where kind in ('financially_invalidated','reliability_only');
alter table booking_engine.release_financial_decisions enable row level security;
revoke all on booking_engine.release_financial_decisions from public,anon,authenticated,service_role;

create function public.favored_release_financial_decision(wanted uuid, operation uuid default null,
  classification text default null, note text default null, principal integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); r public.booking_requests; cancellation booking_engine.v1_cancellations;
  issue trust_ops.cases; prior booking_engine.release_financial_decisions; before_change jsonb;
  independent boolean; stylist boolean; recovered boolean; reversed boolean;
  available integer; fee integer:=0; extra integer:=0; is_voluntary boolean;
begin
  select * into r from public.booking_requests where id=wanted;
  select * into cancellation from booking_engine.v1_cancellations where booking_id=wanted;
  if cancellation.booking_id is null then return null; end if;
  stylist:=trust_ops.participant(wanted,actor)='stylist' and exists(
    select from public.businesses where id=r.business_id and status<>'suspended');
  independent:=trust_ops.has_role(actor,'finance') and trust_ops.participant(wanted,actor) is null;
  if not (coalesce(stylist,false) or independent) then
    raise exception 'Financial decision unavailable.' using errcode='42501';
  end if;
  perform trust_ops.money_lock(wanted);
  select * into issue from trust_ops.cases where booking_id=wanted and kind='refund'
    order by (status<>'resolved') desc,created_at desc limit 1 for update;
  recovered:=cancellation.reason='late_customer' and exists(
    select from booking_engine.released_openings o
    join public.booking_requests replacement on replacement.id=o.replacement_booking
    join public.bookings b on b.id=replacement.id and b.active_quote_id=o.replacement_quote
    join stripe_sandbox.charges charge on charge.booking_id=replacement.id and charge.phase='deposit' and charge.disposition='accepted'
    where o.booking_id=wanted and replacement.status in ('confirmed','in_progress','completed'));
  reversed:=cancellation.reason='confirmed_no_show' and exists(select from booking_engine.v1_no_shows
    where booking_id=wanted and state='dismissed' and appeal_outcome='reversed');
  select coalesce(sum(o.forfeited),0)::integer into available from stripe_sandbox.v1_refund_obligations o where o.booking_id=wanted;
  if classification is null then
    return jsonb_build_object('can_review',independent and reversed and issue.id is not null,
      'can_offer',coalesce(stylist,false) and recovered and available>0,
      'eligible_principal',available,'recovered',recovered,'case_id',issue.id,
      'decisions',(select coalesce(jsonb_agg(jsonb_build_object('kind',d.kind,'note',d.explanation,
        'principal',d.additional_principal,'fee',d.additional_fee,'at',d.recorded_at) order by d.recorded_at),'[]')
        from booking_engine.release_financial_decisions d where d.booking_id=wanted));
  end if;
  note:=trust_ops.check_text(note,2000);
  if operation is null then raise exception 'Operation reference required.' using errcode='22023'; end if;
  select * into prior from booking_engine.release_financial_decisions where id=operation;
  if prior.id is not null then
    if prior.actor_id=actor and prior.booking_id=wanted and prior.kind=classification
      and prior.explanation=note and (classification<>'voluntary_recovery' or prior.additional_principal=principal) then
      return jsonb_build_object('case_id',prior.case_id);
    end if;
    raise exception 'Operation reference already used.' using errcode='22023';
  end if;
  is_voluntary:=classification='voluntary_recovery';
  if is_voluntary then
    if not (coalesce(stylist,false) and recovered) then raise exception 'Recovered appointment required.' using errcode='42501'; end if;
    if principal is null or principal not between 1 and available then
      raise exception 'Amount exceeds the retained principal.' using errcode='22023';
    end if;
    extra:=principal;
  elsif classification in ('financially_invalidated','reliability_only') and independent and reversed and issue.id is not null then
    if exists(select from booking_engine.release_financial_decisions where booking_id=wanted and kind<>'voluntary_recovery') then
      raise exception 'Finance already classified this appeal.' using errcode='22023';
    end if;
    if classification='financially_invalidated' then
      extra:=available;
      select coalesce(sum(fee_paid-fee_refund),0)::integer into fee from stripe_sandbox.v1_refund_obligations where booking_id=wanted;
    end if;
  else
    raise exception 'Authorized financial classification required.' using errcode='42501';
  end if;
  if (extra>0 or fee>0) and exists(select from stripe_sandbox.v1_refund_obligations o
    cross join lateral stripe_sandbox.v1_refund_position(o.booking_id,o.charge_id) p
    where o.booking_id=wanted and p.state not in ('ready','reconciled')) then
    raise exception 'Reconcile pending refunds and disputes before changing this disposition.' using errcode='22023';
  end if;
  if (extra>0 or fee>0) and exists(select from stripe_sandbox.jobs j join stripe_sandbox.v1_refund_obligations o
    on j.input->>'charge'=o.charge_id where o.booking_id=wanted and j.operation='refund' and
    not exists(select from stripe_sandbox.refunds f where f.job_id=j.id and f.status in ('succeeded','failed','canceled'))) then
    raise exception 'An earlier refund is still being processed.' using errcode='22023';
  end if;
  select coalesce(jsonb_agg(to_jsonb(o) order by o.charge_id),'[]') into before_change
    from stripe_sandbox.v1_refund_obligations o where o.booking_id=wanted;
  if is_voluntary then
    update stripe_sandbox.v1_refund_obligations set forfeited=forfeited-extra,principal_refund=principal_refund+extra
      where booking_id=wanted and forfeited>=extra;
    if not found then raise exception 'Retained payment needs finance review.' using errcode='22023'; end if;
  elsif classification='financially_invalidated' then
    update stripe_sandbox.v1_refund_obligations set forfeited=0,principal_refund=principal_paid,fee_refund=fee_paid
      where booking_id=wanted;
  end if;
  if issue.id is null then
    insert into trust_ops.cases(booking_id,business_id,opened_by,kind)
      values(wanted,r.business_id,actor,'refund') returning * into issue;
  end if;
  if extra>0 or fee>0 then
    update trust_ops.cases set status='review',refund_job=null,outcome=null where id=issue.id;
  end if;
  insert into booking_engine.release_financial_decisions(id,booking_id,case_id,actor_id,kind,explanation,
    previous_obligations,additional_principal,additional_fee)
    values(operation,wanted,issue.id,actor,classification,note,before_change,extra,fee);
  insert into trust_ops.case_events(id,case_id,actor_id,actor_role,kind,body)
    values(operation,issue.id,actor,case when is_voluntary then 'participant' else 'finance' end,
      classification,note);
  insert into trust_ops.audit(actor_id,action,subject,reason)
    values(actor,'v1.deposit.'||classification,wanted::text,note);
  return jsonb_build_object('case_id',issue.id);
end $$;
revoke all on function public.favored_release_financial_decision(uuid,uuid,text,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.favored_release_financial_decision(uuid,uuid,text,text,integer) to authenticated;

-- Guard deferred guardian enrollment at the API boundary and preserve historical intake.
revoke execute on function public.favored_v1_guardian_request(uuid,text,uuid,timestamptz,text,boolean,uuid[],text,text,boolean) from authenticated;
notify pgrst, 'reload schema';
