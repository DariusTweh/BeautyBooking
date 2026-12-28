create or replace function platform_ops.group_confirmed(agreement uuid) returns void
language plpgsql security definer set search_path='' as $$
declare e group_ops.events; party uuid; item record; notice uuid; stylist uuid;
begin
  select event.* into e from group_pay.plans p join group_ops.quotes q on q.id=p.quote_id
  join group_ops.events event on event.id=p.event_id and event.accepted_quote=q.id
  where p.quote_id=agreement and p.state='confirmed' and event.status='confirmed' and q.merchant_account_id is not null;
  if e.id is null then return; end if;
  select owner_id into stylist from public.businesses where id=e.business_id;
  for party in select e.organizer_id union select stylist union
    select c.actor_id from group_pay.quote_consents c where c.quote_id=agreement
  loop
    perform platform_ops.enqueue_notification(party,'email','confirmation',
      'direct-group-confirmed:'||agreement||':'||party,jsonb_build_object('group_event_id',e.id,'kind','group_confirmed'));
  end loop;
  for item in select i.*,c.actor_id,concat_ws(E'\n',nullif(i.prep,''),nullif(policy.policy->>'preparation',''),
      case when policy.policy->>'washed_hair'='true' then 'Arrive with washed hair.' end,
      case when policy.policy->>'blow_dried'='true' then 'Arrive with blow-dried hair.' end,
      case when policy.policy->>'detangled'='true' then 'Arrive with detangled hair.' end,
      nullif(policy.policy->>'materials','')) as preparation from group_ops.quote_items i
    join group_pay.quote_consents c on c.quote_id=i.quote_id and c.guest_id=i.guest_id
    join group_ops.guests g on g.id=i.guest_id and g.requested
    left join group_ops.policy_snapshots policy on policy.quote_id=i.quote_id and policy.guest_id=i.guest_id
    where i.quote_id=agreement and (btrim(i.prep)<>'' or policy.policy->>'enabled'='true') and i.starts_at-interval '24 hours'>clock_timestamp()
  loop
    if item.preparation='' then continue; end if;
    notice:=platform_ops.enqueue_notification(item.actor_id,'email','appointment_reminder',
      'direct-group-prep:'||agreement||':'||item.guest_id,
      jsonb_build_object('group_event_id',e.id,'quote_id',agreement,'guest_id',item.guest_id,'reminder_kind','group_preparation',
        'reminder_text',to_char(item.starts_at at time zone e.timezone,'FMDay, FMMonth FMDD at HH12:MI AM')||' ('||e.timezone||')'||E'\n'||item.preparation));
    update platform_ops.notification_outbox set next_attempt_at=item.starts_at-interval '24 hours' where id=notice and status='queued';
  end loop;
end $$;
