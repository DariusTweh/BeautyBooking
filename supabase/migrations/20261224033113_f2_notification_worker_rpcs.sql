-- Pass F2 hardening: keep notification delivery behind a dedicated login role
-- and narrow worker RPCs. The role is intentionally NOLOGIN here; the owner
-- sets its password and enables LOGIN out-of-band after reviewing the grants.

do $$
begin
  if not exists (select 1 from pg_roles where rolname='beauty_notification_worker') then
    create role beauty_notification_worker nologin noinherit nobypassrls;
  else
    alter role beauty_notification_worker nologin noinherit nobypassrls;
  end if;
end $$;

revoke all on schema platform_ops from beauty_notification_worker;
grant usage on schema platform_ops to beauty_notification_worker;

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
        and o.next_attempt_at<=clock_timestamp() and o.attempts<8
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
    select c.id,c.recipient,u.email,p.phone_e164,c.channel,c.purpose,c.payload,c.attempts,c.provider_id
    from claimed c
    join auth.users u on u.id=c.recipient
    left join platform_ops.notification_preferences p on p.user_id=c.recipient;
end $$;

create or replace function platform_ops.notification_mark_sent(wanted uuid, provider text default null)
returns void
language plpgsql security definer set search_path='' as $$
begin
  update platform_ops.notification_outbox
    set status='sent', provider_id=coalesce(provider_id,provider), sent_at=clock_timestamp(),
        updated_at=clock_timestamp(), last_error=null
    where id=wanted and status='sending';
  if not found then raise exception 'Notification is not in a sending state.' using errcode='22023'; end if;
end $$;

create or replace function platform_ops.notification_mark_failed(wanted uuid, failure text)
returns void
language plpgsql security definer set search_path='' as $$
begin
  update platform_ops.notification_outbox
    set status='failed', last_error=left(coalesce(failure,'provider error'),500),
        next_attempt_at=clock_timestamp()+make_interval(mins=>least(60,power(2,attempts)::integer)),
        updated_at=clock_timestamp()
    where id=wanted and status='sending';
  if not found then raise exception 'Notification is not in a sending state.' using errcode='22023'; end if;
end $$;

create or replace function platform_ops.notification_apply_delivery(
  provider_name text, provider_event text, event_kind text, details jsonb,
  occurred timestamptz default clock_timestamp()
)
returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid; failed boolean;
begin
  result:=platform_ops.record_notification_delivery(provider_name,provider_event,event_kind,details,occurred);
  failed:=event_kind ilike '%bounced%' or event_kind ilike '%complained%' or event_kind ilike '%failed%';
  if details->>'provider_id' is not null then
    update platform_ops.notification_outbox
      set status=case when failed then 'failed' else 'sent' end,
          last_error=case when failed then 'Provider delivery event: '||event_kind else null end,
          sent_at=case when failed then sent_at else coalesce(sent_at,clock_timestamp()) end,
          updated_at=clock_timestamp()
      where provider_id=details->>'provider_id';
    if failed then
      perform platform_ops.raise_alert(
        'warning','notification_delivery_failed','Provider reported a notification delivery failure.',
        jsonb_build_object('provider',provider_name,'provider_id',details->>'provider_id','event_id',provider_event),
        provider_name||':'||(details->>'provider_id')
      );
    end if;
  end if;
  return result;
end $$;

do $$
declare item record;
begin
  for item in select * from (values
    ('platform_ops.notification_claim(integer)'::text),
    ('platform_ops.notification_mark_sent(uuid,text)'::text),
    ('platform_ops.notification_mark_failed(uuid,text)'::text),
    ('platform_ops.notification_apply_delivery(text,text,text,jsonb,timestamptz)'::text)
  ) as grants(signature) loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',item.signature);
  end loop;
end $$;

grant execute on function platform_ops.notification_claim(integer) to beauty_notification_worker;
grant execute on function platform_ops.notification_mark_sent(uuid,text) to beauty_notification_worker;
grant execute on function platform_ops.notification_mark_failed(uuid,text) to beauty_notification_worker;
grant execute on function platform_ops.notification_apply_delivery(text,text,text,jsonb,timestamptz) to beauty_notification_worker;

-- Public only as a tightly locked PostgREST entry point for the dedicated
-- Supabase Edge receiver. The receiver authenticates with service_role; all
-- other database roles are rejected before the internal worker RPC runs.
create or replace function public.resend_webhook_ingest(
  provider_event text, event_kind text, details jsonb, occurred timestamptz default clock_timestamp()
)
returns uuid
language plpgsql security definer set search_path='' as $$
begin
  if current_setting('request.jwt.claim.role',true)<>'service_role' then
    raise exception 'Service role is required for the webhook receiver.' using errcode='42501';
  end if;
  return platform_ops.notification_apply_delivery('resend',provider_event,event_kind,details,occurred);
end $$;
revoke all on function public.resend_webhook_ingest(text,text,jsonb,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.resend_webhook_ingest(text,text,jsonb,timestamptz) to service_role;
