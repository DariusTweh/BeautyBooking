alter table platform_ops.notification_preferences add column visit_followups boolean not null default false;

create function public.get_visit_followups() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((select visit_followups from platform_ops.notification_preferences where user_id=booking_engine.actor()),false);
$$;
create function public.set_visit_followups(enabled boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare customer uuid:=booking_engine.actor();
begin
  if customer is null or enabled is null then raise exception 'Notification preference unavailable.' using errcode='42501'; end if;
  insert into platform_ops.notification_preferences(user_id,visit_followups) values(customer,enabled)
    on conflict(user_id) do update set visit_followups=excluded.visit_followups,updated_at=clock_timestamp();
  if not enabled then update platform_ops.notification_outbox o set status='cancelled',updated_at=clock_timestamp()
    where o.recipient=customer and o.status in ('queued','failed') and o.payload->>'reminder_kind' in ('review','rebooking','rewards'); end if;
  return enabled;
end $$;
revoke execute on function public.get_visit_followups(),public.set_visit_followups(boolean) from public,anon,authenticated,service_role;
grant execute on function public.get_visit_followups(),public.set_visit_followups(boolean) to authenticated;

create function platform_ops.schedule_visit_followups() returns trigger
language plpgsql security definer set search_path='' as $$
declare customer uuid; active uuid; days integer;
begin
  if new.kind<>'completed' then return new; end if;
  select r.customer_id,b.active_quote_id,(g.policy->>'rebook_days')::int into customer,active,days
    from public.booking_requests r join public.bookings b on b.id=r.id
    left join booking_engine.quote_guidance g on g.quote_id=b.active_quote_id where r.id=new.request_id;
  if active is null or not exists(select from platform_ops.notification_preferences p where p.user_id=customer and p.email_enabled and p.visit_followups)
  then return new; end if;
  perform platform_ops.enqueue_booking_reminder(customer,new.request_id,active,'review',clock_timestamp()+interval '1 day',
    'Your appointment is complete. You can leave a review in your Favored appointment.');
  if days between 1 and 365 then
    perform platform_ops.enqueue_booking_reminder(customer,new.request_id,active,'rebooking',clock_timestamp()+make_interval(days=>days),
      'Ready for another visit? Open your Favored appointment history to review current services and available times.');
  end if;
  return new;
end $$;
create trigger schedule_visit_followups after insert on public.booking_events
for each row execute function platform_ops.schedule_visit_followups();
revoke execute on function platform_ops.schedule_visit_followups() from public,anon,authenticated,service_role;

create or replace function platform_ops.reminder_send_allowed(wanted uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare item platform_ops.notification_outbox; eligible boolean;
begin
  select * into item from platform_ops.notification_outbox where id=wanted for update;
  if item.status is distinct from 'sending' or item.purpose is distinct from 'appointment_reminder' then return false; end if;
  if item.payload->>'reminder_kind'='group_preparation' then
    select exists(
      select from group_ops.events e join group_pay.plans p on p.quote_id=e.accepted_quote
      join group_ops.quote_items i on i.quote_id=p.quote_id
      join group_ops.guests g on g.id=i.guest_id and g.requested
      join group_pay.quote_consents c on c.quote_id=p.quote_id and c.guest_id=i.guest_id
      where e.id::text=item.payload->>'group_event_id' and i.guest_id::text=item.payload->>'guest_id'
        and p.quote_id::text=item.payload->>'quote_id' and e.status='confirmed'
        and p.state='confirmed' and i.starts_at>clock_timestamp() and c.actor_id=item.recipient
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

create function platform_ops.schedule_pending_deposit() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select from booking_engine.quote_guidance where quote_id=new.quote_id and policy->>'enabled'='true')
    or new.hold_expires_at<=clock_timestamp()+interval '5 minutes' then return new; end if;
  perform platform_ops.enqueue_booking_reminder(new.customer_id,new.booking_id,new.quote_id,'deposit',
    least(new.hold_expires_at-interval '2 minutes',clock_timestamp()+interval '5 minutes'),
    'Your appointment is awaiting payment. Review the current hold and deposit in Favored.');
  return new;
end $$;
create trigger schedule_pending_deposit after insert on stripe_sandbox.snapshots
for each row execute function platform_ops.schedule_pending_deposit();
revoke execute on function platform_ops.schedule_pending_deposit() from public,anon,authenticated,service_role;


create function platform_ops.schedule_reward_progress() returns trigger
language plpgsql security definer set search_path='' as $$
declare active uuid;
begin
  if not new.qualifies or exists(select from platform_ops.welcome_rewards r where r.customer_id=new.customer_id and r.earned_at is not null)
    or not exists(select from platform_ops.notification_preferences p where p.user_id=new.customer_id and p.email_enabled and p.visit_followups)
    then return new; end if;
  select b.active_quote_id into active from public.bookings b where b.id=new.booking_id;
  if active is not null then
    perform platform_ops.enqueue_booking_reminder(new.customer_id,new.booking_id,active,'rewards',
      clock_timestamp()+interval '1 hour','A qualifying visit was added. Open your Favored account to see your welcome reward progress.');
  end if;
  return new;
end $$;
create trigger schedule_reward_progress after insert or update of qualifies on platform_ops.welcome_reward_progress
for each row execute function platform_ops.schedule_reward_progress();
revoke execute on function platform_ops.schedule_reward_progress() from public,anon,authenticated,service_role;
