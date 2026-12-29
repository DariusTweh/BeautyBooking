alter table stripe_sandbox.disputes add column response_due_at timestamptz;
alter table group_pay.disputes add column response_due_at timestamptz, add column reason text;
grant insert(response_due_at), update(response_due_at) on stripe_sandbox.disputes to beauty_sandbox_worker;
grant insert(response_due_at,reason), update(response_due_at,reason) on group_pay.disputes to beauty_sandbox_worker;

create function public.group_accepted_policy_history(wanted uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with viewer as (select booking_engine.actor() as id)
  select coalesce(jsonb_agg(jsonb_build_object('guest',g.id,'name',i.guest_name,'quote',q.id,'version',q.version,
    'starts',i.starts_at,'policy',s.policy,'acceptedAt',c.accepted_at,'authority',c.authority,
    'current',q.id=e.accepted_quote,'cancelledAt',g.cancellation_requested_at,
    'notifications',coalesce((
      select jsonb_agg(jsonb_build_object('status',o.status,'type',o.payload->>'reminder_kind','at',o.next_attempt_at)
        order by o.created_at)
      from platform_ops.notification_outbox o where o.payload->>'guest_id'=g.id::text and o.payload->>'quote_id'=q.id::text
        and (o.recipient=v.id or b.owner_id=v.id)
    ),'[]'::jsonb)) order by q.version desc,i.position),'[]'::jsonb)
  from group_ops.events e join public.businesses b on b.id=e.business_id
  join group_ops.quotes q on q.event_id=e.id
  join group_ops.quote_items i on i.quote_id=q.id
  join group_ops.guests g on g.id=i.guest_id
  join group_pay.quote_consents c on c.quote_id=q.id and c.guest_id=g.id
  join group_ops.policy_snapshots s on s.quote_id=q.id and s.guest_id=g.id
  cross join viewer v where e.id=wanted
    and (b.owner_id=v.id or c.actor_id=v.id and (g.guest_user=v.id or g.guest_user is null and exists(
      select from group_pay.representatives r where r.event_id=e.id and r.guest_id=g.id and r.actor_id=v.id)));
$$;

create function public.report_appointment_late_fee(wanted uuid, operation uuid, explanation text) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); target uuid;
begin
  if not exists(select from public.booking_requests r join public.bookings b on b.id=r.id
    where r.id=wanted and r.customer_id=actor) then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  target:=trust_ops.write('report',jsonb_build_object('target',wanted,'operation',operation,'kind','dispute','body',explanation));
  update trust_ops.cases set review_topic='late_fee' where id=target and booking_id=wanted and opened_by=actor and kind='dispute';
  if not found then raise exception 'Late fee case unavailable.' using errcode='42501'; end if;
  return target;
end $$;

create function public.export_chargeback_evidence(reference text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare reviewer uuid:=trust_ops.actor(); payload jsonb;
begin
  if not trust_ops.has_role(reviewer,'finance') then raise exception 'Finance access required.' using errcode='42501'; end if;
  if reference is null or reference !~ '^dp_[A-Za-z0-9]{3,150}$' then return null; end if;
  select jsonb_build_object('scope','individual','dispute',d.id,'charge',c.id,'merchant',route.merchant_account_id,
    'responseDueAt',d.response_due_at,'reason',d.reason,'providerStatus',d.status,'disputedCents',d.amount,
    'capturedCents',c.gross,'refundedCents',c.external_refunded,'appointment',r.id,'appointmentStatus',r.status,
    'service',r.service_name,'originalQuote',snap.quote_id,'originalPayer',snap.customer_id,'timezone',r.timezone,
    'policies',(select coalesce(jsonb_agg(jsonb_build_object('quote',q.id,'startsAt',q.starts_at,
      'acceptedAt',a.accepted_at,'policy',a.policy) order by a.accepted_at),'[]'::jsonb)
      from booking_engine.policy_acceptances a join public.booking_quotes q on q.id=a.quote_id where q.request_id=r.id),
    'changes',(select coalesce(jsonb_agg(jsonb_build_object('kind',ev.kind,'at',ev.created_at) order by ev.created_at),'[]'::jsonb)
      from public.booking_events ev where ev.request_id=r.id),
    'notifications',(select coalesce(jsonb_agg(jsonb_build_object('purpose',o.purpose,'status',o.status,'createdAt',o.created_at,
      'providerReceipts',(select coalesce(jsonb_agg(jsonb_build_object('type',receipt.event_type,'at',receipt.occurred_at)),'[]'::jsonb)
        from platform_ops.notification_delivery_events receipt where receipt.outbox_id=o.id)) order by o.created_at),'[]'::jsonb)
      from platform_ops.notification_outbox o where o.payload->>'booking_id'=r.id::text and o.recipient=snap.customer_id))
  into payload from stripe_sandbox.disputes d join stripe_sandbox.charges c on c.id=d.charge_id
  join stripe_sandbox.payment_routes route on route.booking_id=c.booking_id
  join stripe_sandbox.checkouts k on k.id=c.checkout_id join stripe_sandbox.snapshots snap on snap.id=k.snapshot_id
  join public.booking_requests r on r.id=c.booking_id where d.id=reference;

  if payload is null then
    select jsonb_build_object('scope','group','dispute',d.id,'charge',c.id,'merchant',q.merchant_account_id,
      'responseDueAt',d.response_due_at,'reason',d.reason,'providerStatus',d.status,'disputedCents',d.cents,
      'capturedCents',c.cents,'refundedCents',c.refunded_cents,'appointment',e.id,'appointmentStatus',e.status,
      'originalQuote',q.id,'originalPayer',k.payer_id,'timezone',e.timezone,
      'places',(select coalesce(jsonb_agg(jsonb_build_object('place',i.guest_id,'service',i.service_name,
        'startsAt',i.starts_at,'principalCents',line.cents,'bookingFeeCents',line.booking_fee_cents,
        'acceptedAt',a.accepted_at,'authority',a.authority,'policy',s.policy,'cancelledAt',g.cancellation_requested_at,
        'notifications',(select coalesce(jsonb_agg(jsonb_build_object('type',o.purpose,'state',o.status,'createdAt',o.created_at,
          'sentAt',o.sent_at) order by o.created_at),'[]'::jsonb) from platform_ops.notification_outbox o
          where o.payload->>'quote_id'=q.id::text and o.payload->>'guest_id'=i.guest_id::text
            and o.recipient is not distinct from a.actor_id)) order by i.position),'[]'::jsonb)
        from group_pay.checkout_lines line join group_ops.quote_items i on i.quote_id=q.id and i.guest_id=line.guest_id
        join group_ops.guests g on g.id=i.guest_id left join group_ops.policy_snapshots s on s.quote_id=q.id and s.guest_id=i.guest_id
        left join group_pay.quote_consents a on a.quote_id=q.id and a.guest_id=i.guest_id where line.checkout_id=k.id))
    into payload from group_pay.disputes d join group_pay.charges c on c.id=d.charge_id
    join group_pay.checkouts k on k.id=c.checkout_id join group_ops.quotes q on q.id=k.quote_id
    join group_ops.events e on e.id=k.event_id where d.id=reference;
  end if;
  if payload is null then return null; end if;
  insert into trust_ops.audit(actor_id,action,subject) values(reviewer,'chargeback_evidence_export',reference);
  return jsonb_build_object('exportedAt',clock_timestamp(),'requiresHumanReview',true)||payload;
end $$;
revoke execute on function public.group_accepted_policy_history(uuid),public.report_appointment_late_fee(uuid,uuid,text),
  public.export_chargeback_evidence(text) from public,anon,authenticated,service_role;
grant execute on function public.group_accepted_policy_history(uuid),public.report_appointment_late_fee(uuid,uuid,text),
  public.export_chargeback_evidence(text) to authenticated;
