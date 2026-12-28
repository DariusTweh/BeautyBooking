alter table platform_ops.notification_outbox
  drop constraint notification_outbox_status_check,
  add constraint notification_outbox_status_check
    check (status in ('queued','sending','sent','delivered','failed','opted_out','cancelled','suppressed'));

create index notification_delivery_unlinked_provider_idx
  on platform_ops.notification_delivery_events(provider,(payload->>'provider_id')) where outbox_id is null;

create function platform_ops.reconcile_resend_delivery(wanted uuid, reference text) returns void
language plpgsql security definer set search_path='' as $$
declare latest_kind text;
begin
  update platform_ops.notification_delivery_events
    set outbox_id=wanted
    where provider='resend' and outbox_id is null and payload->>'provider_id'=reference;
  select event_type into latest_kind
    from platform_ops.notification_delivery_events
    where outbox_id=wanted and provider='resend'
      and event_type in ('email.delivered','email.bounced','email.failed','email.complained','email.suppressed')
    order by occurred_at desc,(event_type<>'email.delivered') desc,provider_event_id desc limit 1;
  if latest_kind is null then return; end if;
  update platform_ops.notification_outbox
    set status=case latest_kind when 'email.delivered' then 'delivered'
      when 'email.suppressed' then 'suppressed' else 'failed' end,
        last_error=case when latest_kind<>'email.delivered' then 'Provider delivery event: '||latest_kind end,
        updated_at=clock_timestamp()
    where id=wanted and provider_id=reference and status in ('sent','delivered','failed','suppressed');
end $$;
revoke execute on function platform_ops.reconcile_resend_delivery(uuid,text) from public,anon,authenticated,service_role;

-- Keep failed delivery receipts terminal. Only sends without a provider ID
-- may need another dispatch attempt. A retry uses the original idempotency key.
drop index platform_ops.notification_outbox_ready;
create index notification_outbox_ready on platform_ops.notification_outbox(next_attempt_at,created_at)
  where status in ('queued','failed') and provider_id is null;

create or replace function platform_ops.notification_claim(batch integer default 25)
returns table(
  id uuid,
  recipient uuid,
  email text,
  phone text,
  channel text,
  purpose text,
  payload jsonb,
  attempts integer,
  provider_id text
)
language plpgsql security definer set search_path='' as $$
begin
  return query
    with candidates as (
      select o.id
      from platform_ops.notification_outbox o
      where (o.status in ('queued','failed') or
        (o.status='sending' and o.updated_at<clock_timestamp()-interval '10 minutes'))
        and o.provider_id is null and o.next_attempt_at<=clock_timestamp() and o.attempts<8
      order by o.created_at
      for update skip locked
      limit greatest(1,least(coalesce(batch,25),100))
    ), claimed as (
      update platform_ops.notification_outbox o
        set status='sending', attempts=o.attempts+1, updated_at=clock_timestamp()
      from candidates c
      where c.id=o.id
      returning o.id,o.recipient,o.channel,o.purpose,o.payload,o.attempts,o.provider_id
    )
    select c.id::uuid,
      c.recipient::uuid,
      u.email::text,
      p.phone_e164::text,
      c.channel::text,
      c.purpose::text,
      c.payload::jsonb,
      c.attempts::integer,
      c.provider_id::text
    from claimed c
    join auth.users u on u.id=c.recipient
    left join platform_ops.notification_preferences p on p.user_id=c.recipient;
end $$;

create or replace function platform_ops.notification_mark_sent(wanted uuid, provider text default null)
returns void
language plpgsql security definer set search_path='' as $$
declare delivery_channel text;
begin
  if provider is not null then
    perform pg_advisory_xact_lock(hashtextextended(provider,58120));
  end if;
  update platform_ops.notification_outbox
    set status='sent',provider_id=coalesce(provider_id,provider),sent_at=clock_timestamp(),
        updated_at=clock_timestamp(),last_error=null
    where id=wanted and status='sending'
    returning channel into delivery_channel;
  if not found then raise exception 'Notification is not in a sending state.' using errcode='22023'; end if;
  if delivery_channel='email' and provider is not null then
    perform platform_ops.reconcile_resend_delivery(wanted,provider);
  end if;
end $$;

create or replace function platform_ops.notification_apply_delivery(
  provider_name text, provider_event text, event_kind text, details jsonb,
  occurred timestamptz default clock_timestamp()
)
returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid; linked uuid; reference text:=details->>'provider_id';
begin
  if provider_name='resend' and reference is not null then
    perform pg_advisory_xact_lock(hashtextextended(reference,58120));
  end if;
  result:=platform_ops.record_notification_delivery(provider_name,provider_event,event_kind,details,occurred);
  if result is null or provider_name<>'resend' or reference is null then return result; end if;

  select id into linked from platform_ops.notification_outbox where provider_id=reference and channel='email';
  if linked is not null then perform platform_ops.reconcile_resend_delivery(linked,reference); end if;
  if event_kind in ('email.bounced','email.failed','email.complained','email.suppressed') then
    perform platform_ops.raise_alert(
      'warning','notification_delivery_failed','Provider reported a notification delivery failure.',
      jsonb_build_object('provider',provider_name,'provider_id',reference,'event_id',provider_event),
      provider_name||':'||reference
    );
  end if;
  return result;
end $$;
