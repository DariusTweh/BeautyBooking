-- Display the participant's local wall-clock time and offset, including on the
-- repeated hour at the end of daylight saving time.
create function platform_ops.group_notice_time(instant timestamptz, zone text) returns text
language sql stable set search_path='' as $$
  select to_char(instant at time zone zone,'FMDay, FMMonth FMDD at HH12:MI AM')
    || ' (' || zone || ', UTC' || case when utc_offset < interval '0' then '-' else '+' end
    || to_char(greatest(utc_offset,-utc_offset),'HH24:MI') || ')'
  from (select (instant at time zone zone)-(instant at time zone 'UTC') as utc_offset) offsets;
$$;

create or replace function platform_ops.group_confirmed(agreement uuid) returns void
language plpgsql security definer set search_path='' as $$
declare e group_ops.events; party uuid; item record; reminder record; notice uuid; stylist uuid;
  preparation text; appointment_label text; cancellation_at timestamptz; reschedule_at timestamptz;
  dropoff_at timestamptz; current_time_at timestamptz:=clock_timestamp();
begin
  select event.* into e from group_pay.plans p join group_ops.quotes q on q.id=p.quote_id
  join group_ops.events event on event.id=p.event_id and event.accepted_quote=q.id
  where p.quote_id=agreement and p.state='confirmed' and event.status='confirmed' and q.merchant_account_id is not null;
  if e.id is null then return; end if;
  select owner_id into stylist from public.businesses where id=e.business_id;
  for party in select e.organizer_id union select stylist union
    select c.actor_id from group_pay.quote_consents c
      join group_ops.guests g on g.id=c.guest_id and g.requested where c.quote_id=agreement
  loop
    perform platform_ops.enqueue_notification(party,'email','confirmation',
      'direct-group-confirmed:'||agreement||':'||party,jsonb_build_object('group_event_id',e.id,'kind','group_confirmed'));
  end loop;

  for item in select i.guest_id,i.starts_at,i.prep,c.actor_id,
      case when snap.policy->>'enabled'='false' then '{}'::jsonb else coalesce(snap.policy,'{}'::jsonb) end as terms
    from group_ops.quote_items i
    join group_pay.quote_consents c on c.quote_id=i.quote_id and c.guest_id=i.guest_id
    join group_ops.guests g on g.id=i.guest_id and g.requested
    left join group_ops.policy_snapshots snap on snap.quote_id=i.quote_id and snap.guest_id=i.guest_id
    where i.quote_id=agreement and i.starts_at>current_time_at
  loop
    appointment_label:=platform_ops.group_notice_time(item.starts_at,e.timezone);
    preparation:=concat_ws(E'\n',nullif(btrim(item.prep),''),
      nullif(item.terms->>'preparation',''),
      case when item.terms->>'washed_hair'='true' then 'Arrive with washed hair.' end,
      case when item.terms->>'blow_dried'='true' then 'Arrive with blow-dried hair.' end,
      case when item.terms->>'detangled'='true' then 'Arrive with detangled hair.' end,
      nullif(item.terms->>'materials',''),nullif(item.terms->>'product_restrictions',''));
    cancellation_at:=item.starts_at-make_interval(hours=>(item.terms->>'cancellation_hours')::integer);
    reschedule_at:=item.starts_at-make_interval(hours=>(item.terms->>'reschedule_hours')::integer);
    dropoff_at:=item.starts_at-make_interval(hours=>(item.terms->>'dropoff_hours')::integer);

    for reminder in select * from (values
      ('group_preparation',item.starts_at-interval '24 hours',item.starts_at,
        case when preparation<>'' then 'Your appointment is '||appointment_label||E'.\n'||preparation end),
      ('group_cancellation',cancellation_at-interval '24 hours',cancellation_at,
        'Your agreed cancellation cutoff is '||platform_ops.group_notice_time(cancellation_at,e.timezone)||'.'),
      ('group_rescheduling',reschedule_at-interval '24 hours',reschedule_at,
        'Your agreed rescheduling cutoff is '||platform_ops.group_notice_time(reschedule_at,e.timezone)||'.'),
      ('group_dropoff',dropoff_at-interval '2 hours',dropoff_at,
        'Hair or wig drop-off is due '||platform_ops.group_notice_time(dropoff_at,e.timezone)||'.'
          ||coalesce(E'\n'||nullif(item.terms->>'dropoff_instructions',''),'')),
      ('group_arrival',item.starts_at-interval '2 hours',item.starts_at,
        case when item.terms ? 'late_minutes' then 'Your appointment is '||appointment_label
          ||'. Your agreed late-arrival grace period is '||(item.terms->>'late_minutes')
          ||' minutes. Review your arrival location in Favored.' end)
    ) as rules(kind,send_at,deadline,body)
    where deadline>current_time_at and body is not null
    loop
      notice:=platform_ops.enqueue_notification(item.actor_id,'email','appointment_reminder',
        case when reminder.kind='group_preparation' then 'direct-group-prep:' else 'direct-group-'||reminder.kind||':' end
          ||agreement||':'||item.guest_id,
        jsonb_build_object('group_event_id',e.id,'quote_id',agreement,'guest_id',item.guest_id,
          'reminder_kind',reminder.kind,'reminder_text',reminder.body,'deadline',reminder.deadline));
      update platform_ops.notification_outbox set next_attempt_at=greatest(reminder.send_at,current_time_at)
        where id=notice and status='queued';
    end loop;
  end loop;
end $$;

create index notification_reminder_group_idx on platform_ops.notification_outbox((payload->>'group_event_id'))
  where purpose='appointment_reminder';

create function platform_ops.revise_group_notices() returns trigger
language plpgsql security definer set search_path='' as $$
declare event_id uuid; place uuid; previous_agreement uuid; new_agreement uuid; notice_kind text;
  party uuid; revision_key text;
begin
  if tg_table_name='guests' then
    if not old.requested or new.requested or new.cancellation_requested_at is null then return new; end if;
    event_id:=new.event_id;
    place:=new.id;
    select e.accepted_quote into previous_agreement from group_ops.events e where e.id=event_id;
    notice_kind:='cancellation';
    revision_key:=place::text;
  else
    if new.status='cancelled' and old.status is distinct from new.status then
      notice_kind:='cancellation';
    elsif new.accepted_quote is distinct from old.accepted_quote then
      notice_kind:='modification';
    else
      return new;
    end if;
    event_id:=new.id;
    previous_agreement:=old.accepted_quote;
    new_agreement:=new.accepted_quote;
    revision_key:=new.revision::text;
  end if;

  if previous_agreement is null then return new; end if;
  update platform_ops.notification_outbox
     set status='cancelled',updated_at=clock_timestamp()
   where purpose='appointment_reminder' and status in ('queued','failed','sending')
     and payload->>'group_event_id'=event_id::text and payload->>'quote_id'=previous_agreement::text
     and (place is null or payload->>'guest_id'=place::text);

  for party in select distinct c.actor_id from group_pay.quote_consents c
    join group_ops.guests g on g.id=c.guest_id
    join group_ops.events e on e.id=g.event_id
    where c.quote_id=previous_agreement and (place is null and g.requested or g.id=place)
      and (place is not null or c.actor_id<>e.organizer_id)
      and (g.guest_user=c.actor_id or (g.guest_user is null and exists(
        select from group_pay.representatives r where r.event_id=e.id and r.guest_id=g.id and r.actor_id=c.actor_id)))
  loop
    perform platform_ops.enqueue_notification(party,'email',notice_kind,
      'group-place-change:'||event_id||':'||previous_agreement||':'||notice_kind||':'||revision_key||':'||party,
      jsonb_build_object('group_event_id',event_id,'kind',
        case when notice_kind='cancellation' then 'group_place_cancelled' else 'group_appointment_changed' end));
  end loop;

  if notice_kind='modification' and new_agreement is not null then
    perform platform_ops.group_confirmed(new_agreement);
  end if;
  return new;
end $$;

create trigger phase5_group_event_notices after update of accepted_quote,status on group_ops.events
for each row execute function platform_ops.revise_group_notices();
create trigger phase5_group_place_notices after update of requested on group_ops.guests
for each row execute function platform_ops.revise_group_notices();

revoke execute on function platform_ops.group_notice_time(timestamptz,text),platform_ops.revise_group_notices()
  from public,anon,authenticated,service_role;

create or replace function platform_ops.reminder_send_allowed(wanted uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare item platform_ops.notification_outbox; eligible boolean;
begin
  select * into item from platform_ops.notification_outbox where id=wanted for update;
  if item.status is distinct from 'sending' or item.purpose is distinct from 'appointment_reminder' then return false; end if;
  if item.payload->>'reminder_kind' in ('group_preparation','group_cancellation','group_rescheduling','group_dropoff','group_arrival') then
    select exists(
      select from group_ops.events e join group_pay.plans p on p.quote_id=e.accepted_quote
      join group_ops.quote_items i on i.quote_id=p.quote_id
      join group_ops.guests g on g.id=i.guest_id and g.requested
      join group_pay.quote_consents c on c.quote_id=p.quote_id and c.guest_id=i.guest_id
      where e.id::text=item.payload->>'group_event_id' and i.guest_id::text=item.payload->>'guest_id'
        and p.quote_id::text=item.payload->>'quote_id' and e.status='confirmed'
        and p.state='confirmed' and i.starts_at>clock_timestamp() and c.actor_id=item.recipient
        and coalesce((item.payload->>'deadline')::timestamptz,i.starts_at)>clock_timestamp()
        and (g.guest_user=c.actor_id or (g.guest_user is null and exists(
          select from group_pay.representatives r where r.event_id=e.id and r.guest_id=g.id and r.actor_id=c.actor_id)))
        and not exists(select from group_pay.completions complete where complete.event_id=e.id and complete.guest_id=g.id)
        and not exists(select from platform_ops.notification_preferences n where n.user_id=item.recipient and not n.email_enabled)
    ) into eligible;
  elsif item.payload->>'reminder_kind'='deposit' then
    select exists(select from public.booking_requests r
      join public.booking_reservations h on h.quote_id=r.pending_quote_id and h.status='held' and h.expires_at>clock_timestamp()
      where r.id::text=item.payload->>'booking_id' and r.pending_quote_id::text=item.payload->>'quote_id'
        and r.status='awaiting_confirmation' and r.customer_id=item.recipient and not trust_ops.financial_hold(r.id)
        and not exists(select from platform_ops.notification_preferences p where p.user_id=item.recipient and not p.email_enabled)
    ) into eligible;
  else
  select exists(
    select 1 from public.booking_requests r join public.bookings b on b.id=r.id
    where r.id::text=item.payload->>'booking_id' and b.active_quote_id::text=item.payload->>'quote_id'
      and r.customer_id=item.recipient
      and (case when item.payload->>'reminder_kind'='balance' then r.status='completed' and platform_ops.booking_balance_open(r.id)
        when item.payload->>'reminder_kind' in ('review','rebooking','rewards') then r.status='completed'
          and exists(select from platform_ops.notification_preferences p where p.user_id=item.recipient and p.visit_followups)
          and (case when item.payload->>'reminder_kind'='rewards' then exists(
            select from platform_ops.welcome_reward_progress progress where progress.booking_id=r.id and progress.qualifies)
            when item.payload->>'reminder_kind'='review' then not exists(select from trust_ops.reviews review where review.booking_id=r.id)
            else not exists(select from public.booking_requests newer where newer.id<>r.id and newer.customer_id=r.customer_id
              and newer.business_id=r.business_id and newer.service_id=r.service_id and newer.created_at>r.created_at
              and newer.status in ('awaiting_confirmation','confirmed','in_progress','completed')) end)
        else r.status='confirmed' and b.starts_at>clock_timestamp() end)
      and not exists(select 1 from platform_ops.notification_preferences p where p.user_id=item.recipient and not p.email_enabled)
  ) into eligible;
  end if;
  if not eligible then
    update platform_ops.notification_outbox set status='cancelled',updated_at=clock_timestamp() where id=wanted;
  end if;
  return eligible;
end;
$$;
