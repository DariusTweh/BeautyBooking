-- A current opening or schedule change must not wait behind historical retry traffic.
create or replace function platform_ops.notification_claim(batch integer default 25)
returns table(id uuid,recipient uuid,email text,phone text,channel text,purpose text,payload jsonb,attempts integer,provider_id text)
language plpgsql security definer set search_path='' as $$
begin
  perform platform_ops.schedule_group_obligation_reminders();
  update platform_ops.notification_outbox o set status='cancelled',updated_at=clock_timestamp()
    where o.id in (select x.outbox_id from platform_ops.group_invitation_envelopes x
      where not exists(select from platform_ops.current_invitation_destination(x.outbox_id)))
      and (o.status in ('queued','failed') or (o.status='sending' and o.updated_at<clock_timestamp()-interval '10 minutes'));
  return query
    with candidates as (
      select o.id from platform_ops.notification_outbox o
      where (o.status in ('queued','failed') or (o.status='sending' and o.updated_at<clock_timestamp()-interval '10 minutes'))
        and o.provider_id is null and o.next_attempt_at<=clock_timestamp() and o.attempts<8
      order by case
          when o.created_at>=clock_timestamp()-interval '1 day' and o.payload->>'purpose'='slot_recovery' then 0
          when o.created_at>=clock_timestamp()-interval '1 day' and o.purpose='reschedule' then 1
          else 2 end,
          o.created_at,o.id for update skip locked limit greatest(1,least(coalesce(batch,25),100))
    ), claimed as (
      update platform_ops.notification_outbox o set status='sending',attempts=o.attempts+1,updated_at=clock_timestamp()
      from candidates c where c.id=o.id returning o.*
    )
    select c.id,c.recipient,case when c.purpose='group_invitation' then invite.email else u.email::text end,
      p.phone_e164::text,c.channel,c.purpose,
      case when invite.secret is not null then c.payload||jsonb_build_object('invite_token',invite.secret) else c.payload end,
      c.attempts,c.provider_id
    from claimed c join auth.users u on u.id=c.recipient
    left join platform_ops.notification_preferences p on p.user_id=c.recipient
    left join lateral platform_ops.current_invitation_destination(c.id) invite on c.purpose='group_invitation'
    order by case
      when c.created_at>=clock_timestamp()-interval '1 day' and c.payload->>'purpose'='slot_recovery' then 0
      when c.created_at>=clock_timestamp()-interval '1 day' and c.purpose='reschedule' then 1
      else 2 end,
      c.created_at,c.id;
end $$;
