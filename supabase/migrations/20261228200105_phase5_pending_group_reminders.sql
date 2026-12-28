create function platform_ops.enqueue_pending_group_reminder(recipient_id uuid, event_id uuid, reminder_kind text,
  body text, due timestamptz, subject jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare notice uuid;
begin
  if recipient_id is null or due is null then return; end if;
  notice:=platform_ops.enqueue_notification(recipient_id,'email','appointment_reminder',
    'pending-group:'||reminder_kind||':'||event_id||':'||coalesce(subject->>'quote_id','')||':'
      ||coalesce(subject->>'guest_id',subject->>'checkout_id')||':'||recipient_id,
    subject||jsonb_build_object('group_event_id',event_id,'reminder_kind',reminder_kind,'reminder_text',body));
  update platform_ops.notification_outbox set next_attempt_at=due where id=notice and status='queued';
end $$;

create function platform_ops.pending_group_reminder_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare place record; plan group_pay.plans; group_event uuid; only_place uuid; current_time_at timestamptz:=clock_timestamp();
begin
  if tg_table_name='checkouts' then
    if new.state='open' and new.session_id is not null and new.expires_at>current_time_at+interval '4 minutes'
      and exists(select from group_ops.quotes where id=new.quote_id and merchant_account_id is not null) then
      perform platform_ops.enqueue_pending_group_reminder(new.payer_id,new.event_id,'group_pending_payment',
        'Your group Checkout is still open. Sign in to review your payment before the hold expires.',
        new.expires_at-interval '3 minutes',jsonb_build_object('checkout_id',new.id,'quote_id',new.quote_id));
    end if;
    return new;
  end if;

  if tg_table_name='plans' then
    plan:=new;
  else
    group_event:=new.event_id;
    if tg_table_name='guests' then
      only_place:=new.id;
      if new.requested and new.service_id is null and new.guest_user is not null and exists(
        select from group_ops.events e where e.id=group_event and e.status='requested'
      ) then
        perform platform_ops.enqueue_pending_group_reminder(new.guest_user,group_event,'group_pending_selection',
          'Your group appointment is waiting for your service selection.',
          current_time_at+interval '1 hour',jsonb_build_object('guest_id',new.id));
      end if;
    else
      only_place:=new.guest_id;
    end if;
    select p.* into plan from group_ops.events e join group_pay.plans p on p.quote_id=e.accepted_quote
      where e.id=group_event and e.status='confirmed';
  end if;

  if plan.state is distinct from 'provisional' or plan.deadline<=current_time_at+interval '5 minutes'
    or not exists(select from group_ops.quotes where id=plan.quote_id and merchant_account_id is not null) then return new; end if;
  for place in select g.id,coalesce(g.guest_user,r.actor_id) as party
    from group_ops.quote_items i join group_ops.guests g on g.id=i.guest_id and g.requested
    left join group_pay.representatives r on r.event_id=g.event_id and r.guest_id=g.id
    where i.quote_id=plan.quote_id and (only_place is null or g.id=only_place)
      and not exists(select from group_pay.quote_consents c where c.quote_id=i.quote_id and c.guest_id=g.id)
  loop
    perform platform_ops.enqueue_pending_group_reminder(place.party,plan.event_id,'group_pending_consent',
      'Please review and accept the terms for your place in the group appointment.',
      least(current_time_at+interval '1 hour',plan.deadline-interval '3 minutes'),
      jsonb_build_object('quote_id',plan.quote_id,'guest_id',place.id));
  end loop;
  return new;
end $$;

create trigger phase5_group_checkout_reminder after update of state,session_id on group_pay.checkouts
for each row execute function platform_ops.pending_group_reminder_changed();
create trigger phase5_group_plan_reminder after insert on group_pay.plans
for each row execute function platform_ops.pending_group_reminder_changed();
create trigger phase5_group_representative_reminder after insert or update on group_pay.representatives
for each row execute function platform_ops.pending_group_reminder_changed();
create trigger phase5_group_selection_reminder after insert or update of guest_user,service_id on group_ops.guests
for each row execute function platform_ops.pending_group_reminder_changed();

create function platform_ops.pending_group_reminder_allowed(item platform_ops.notification_outbox)
returns boolean language sql volatile set search_path='' as $$
  select case item.payload->>'reminder_kind'
    when 'group_pending_selection' then exists(
      select from group_ops.guests g join group_ops.events e on e.id=g.event_id
      where g.id=(item.payload->>'guest_id')::uuid and e.id=(item.payload->>'group_event_id')::uuid
        and e.status='requested' and g.requested and g.service_id is null and g.guest_user=item.recipient
    )
    when 'group_pending_consent' then exists(
      select from group_ops.events e join group_pay.plans p on p.quote_id=e.accepted_quote
      join group_ops.quote_items i on i.quote_id=p.quote_id
      join group_ops.guests g on g.id=i.guest_id
      left join group_pay.representatives r on r.event_id=e.id and r.guest_id=g.id
      where e.id=(item.payload->>'group_event_id')::uuid and p.quote_id=(item.payload->>'quote_id')::uuid
        and g.id=(item.payload->>'guest_id')::uuid and e.status='confirmed' and p.state='provisional'
        and p.deadline>clock_timestamp() and g.requested and coalesce(g.guest_user,r.actor_id)=item.recipient
        and not exists(select from group_pay.quote_consents c where c.quote_id=p.quote_id and c.guest_id=g.id)
    )
    when 'group_pending_payment' then exists(
      select from group_pay.checkouts k
      join group_ops.events e on e.id=k.event_id and e.accepted_quote=k.quote_id
      join group_pay.plans p on p.quote_id=k.quote_id
      where k.id=(item.payload->>'checkout_id')::uuid and k.payer_id=item.recipient
        and e.id=(item.payload->>'group_event_id')::uuid and e.status in ('confirmed','completed')
        and k.state='open' and k.session_id is not null and k.expires_at>clock_timestamp()
        and ((k.phase='deposit' and p.state='provisional' and p.deadline>clock_timestamp())
          or (k.phase='balance' and p.state='confirmed'))
    )
    else false
  end and not exists(select from platform_ops.notification_preferences p where p.user_id=item.recipient and not p.email_enabled);
$$;

revoke execute on function platform_ops.enqueue_pending_group_reminder(uuid,uuid,text,text,timestamptz,jsonb),
  platform_ops.pending_group_reminder_changed(),platform_ops.pending_group_reminder_allowed(platform_ops.notification_outbox)
  from public,anon,authenticated,service_role;

create or replace function platform_ops.reminder_send_allowed(wanted uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare item platform_ops.notification_outbox; eligible boolean;
begin
  select * into item from platform_ops.notification_outbox where id=wanted for update;
  if item.status is distinct from 'sending' or item.purpose is distinct from 'appointment_reminder' then return false; end if;
  if item.payload->>'reminder_kind' in ('group_pending_selection','group_pending_consent','group_pending_payment') then
    eligible:=platform_ops.pending_group_reminder_allowed(item);
  elsif item.payload->>'reminder_kind' in ('group_preparation','group_cancellation','group_rescheduling','group_dropoff','group_arrival') then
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
