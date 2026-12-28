create index notification_outbox_recipient_history on platform_ops.notification_outbox(recipient,created_at desc);

create function public.appointment_notification_history() returns table(
  id uuid, purpose text, status text, activity_at timestamptz, booking_id uuid, group_id uuid
)
language sql stable security definer set search_path='' as $$
  with actor as (select booking_engine.actor() as id)
  select o.id,coalesce(o.payload->>'reminder_kind',o.purpose),
    case o.status
      when 'queued' then case when o.next_attempt_at>statement_timestamp() then 'scheduled' else 'ready' end
      when 'sending' then 'processing'
      when 'sent' then 'provider_accepted'
      when 'failed' then case when o.provider_id is null and o.attempts<8 then 'retrying' else 'failed' end
      when 'opted_out' then 'suppressed'
      else o.status
    end,
    case when o.status='queued' then o.next_attempt_at else o.updated_at end,
    booking.id,event.id
  from platform_ops.notification_outbox o
  cross join actor
  left join public.booking_requests booking on booking.id::text=o.payload->>'booking_id' and booking.customer_id=actor.id
  left join group_ops.events event on event.id::text=o.payload->>'group_event_id' and (
    event.organizer_id=actor.id or exists(
      select from group_ops.guests guest where guest.event_id=event.id and guest.guest_user=actor.id
    ) or exists(
      select from group_pay.representatives representative where representative.event_id=event.id and representative.actor_id=actor.id
    )
  )
  where o.recipient=actor.id and o.channel='email' and (booking.id is not null or event.id is not null)
  order by o.created_at desc,o.id desc limit 30;
$$;
revoke execute on function public.appointment_notification_history() from public,anon,authenticated,service_role;
grant execute on function public.appointment_notification_history() to authenticated;
