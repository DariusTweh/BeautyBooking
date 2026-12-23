-- Pass F2: staging hardening, provider delivery evidence, operational alerts,
-- and human-authorized finance execution. No live-money path is enabled here.

alter table platform_ops.notification_outbox add column if not exists provider_id text;
create index if not exists notification_outbox_provider_idx on platform_ops.notification_outbox(provider_id);

create table platform_ops.notification_delivery_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('resend','twilio')),
  provider_event_id text not null,
  event_type text not null,
  outbox_id uuid references platform_ops.notification_outbox on delete set null,
  payload jsonb not null check (jsonb_typeof(payload)='object'),
  occurred_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp(),
  unique(provider,provider_event_id)
);
create index notification_delivery_outbox_idx on platform_ops.notification_delivery_events(outbox_id,occurred_at);

create table platform_ops.operational_alerts (
  id uuid primary key default gen_random_uuid(),
  severity text not null check (severity in ('info','warning','critical')),
  code text not null,
  message text not null check (char_length(btrim(message)) between 1 and 2000),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details)='object'),
  status text not null default 'open' check (status in ('open','acknowledged','resolved')),
  dedupe_key text,
  acknowledged_by uuid references auth.users,
  acknowledged_at timestamptz,
  resolved_by uuid references auth.users,
  resolved_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create unique index operational_alert_dedupe_open on platform_ops.operational_alerts(dedupe_key)
  where dedupe_key is not null and status in ('open','acknowledged');
create index operational_alert_queue on platform_ops.operational_alerts(status,severity,created_at desc);

create table platform_ops.finance_executions (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null unique references platform_ops.finance_reviews on delete restrict,
  event_id uuid not null references group_ops.events on delete restrict,
  subject_kind text not null check (subject_kind in ('group_refund','group_adjustment','post_transfer_adjustment')),
  subject_id text not null,
  amount_cents integer not null check (amount_cents>=0),
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','reversed')),
  provider_ref text,
  attempts integer not null default 0 check (attempts>=0),
  last_error text,
  requested_by uuid not null references auth.users,
  authorized_by uuid not null references auth.users,
  authorized_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index finance_execution_queue on platform_ops.finance_executions(status,created_at);

alter table platform_ops.notification_delivery_events enable row level security;
alter table platform_ops.operational_alerts enable row level security;
alter table platform_ops.finance_executions enable row level security;
revoke all on platform_ops.notification_delivery_events,platform_ops.operational_alerts,platform_ops.finance_executions
  from public,anon,authenticated,service_role;

create or replace function platform_ops.raise_alert(
  alert_severity text, alert_code text, alert_message text, alert_details jsonb default '{}'::jsonb, alert_dedupe text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  insert into platform_ops.operational_alerts(severity,code,message,details,dedupe_key)
    values(alert_severity,alert_code,alert_message,coalesce(alert_details,'{}'::jsonb),alert_dedupe)
    on conflict (dedupe_key) where dedupe_key is not null and status in ('open','acknowledged') do update
      set severity=excluded.severity,message=excluded.message,details=excluded.details,updated_at=clock_timestamp()
    returning id into result;
  return result;
end $$;
revoke all on function platform_ops.raise_alert(text,text,text,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function platform_ops.raise_alert(text,text,text,jsonb,text) to beauty_sandbox_worker;

create or replace function platform_ops.queue_finance_execution(wanted uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=platform_ops.current_actor(); review platform_ops.finance_reviews; result uuid;
begin
  if not trust_ops.has_role(actor,'finance') then
    raise exception 'Finance staff authorization is required.' using errcode='42501';
  end if;
  select * into review from platform_ops.finance_reviews where id=wanted for update;
  if review.id is null or review.status<>'approved' then
    raise exception 'Only an approved review can be queued.' using errcode='22023';
  end if;
  insert into platform_ops.finance_executions(review_id,event_id,subject_kind,subject_id,amount_cents,requested_by,authorized_by)
    values(review.id,review.event_id,review.subject_kind,review.subject_id,review.requested_cents,review.requested_by,actor)
    on conflict(review_id) do update set authorized_by=excluded.authorized_by,authorized_at=clock_timestamp()
    returning id into result;
  insert into trust_ops.audit(actor_id,action,subject,reason)
    values(actor,'finance_execution_queued',result::text,'Approved finance review queued for provider worker execution.');
  return result;
end $$;
revoke all on function platform_ops.queue_finance_execution(uuid) from public,anon,authenticated,service_role;
grant execute on function platform_ops.queue_finance_execution(uuid) to authenticated;

create or replace function public.finance_execution_queue(wanted uuid) returns uuid
language sql security definer set search_path='' as $$ select platform_ops.queue_finance_execution(wanted) $$;
revoke all on function public.finance_execution_queue(uuid) from public,anon,authenticated,service_role;
grant execute on function public.finance_execution_queue(uuid) to authenticated;

create or replace function platform_ops.claim_finance_execution(batch integer default 25)
returns setof platform_ops.finance_executions
language plpgsql security definer set search_path='' as $$
begin
  return query
    update platform_ops.finance_executions e
      set status='running', attempts=attempts+1, updated_at=clock_timestamp()
    where e.id in (
      select id from platform_ops.finance_executions
      where status='queued' or (status='running' and updated_at<clock_timestamp()-interval '10 minutes')
      order by created_at for update skip locked limit greatest(1,least(batch,100))
    )
    returning e.*;
end $$;
revoke all on function platform_ops.claim_finance_execution(integer) from public,anon,authenticated,service_role;
grant execute on function platform_ops.claim_finance_execution(integer) to beauty_sandbox_worker;

create or replace function platform_ops.finish_finance_execution(
  wanted uuid, next_status text, provider text, provider_error text default null
) returns void language plpgsql security definer set search_path='' as $$
begin
  if next_status not in ('succeeded','failed','reversed') then raise exception 'Invalid finance execution state.' using errcode='22023'; end if;
  update platform_ops.finance_executions
    set status=next_status,provider_ref=coalesce(provider_ref,provider),last_error=provider_error,
        completed_at=case when next_status in ('succeeded','reversed') then clock_timestamp() else null end,
        updated_at=clock_timestamp()
    where id=wanted and status in ('queued','running','failed');
  if not found then raise exception 'Finance execution is not available.' using errcode='22023'; end if;
end $$;
revoke all on function platform_ops.finish_finance_execution(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function platform_ops.finish_finance_execution(uuid,text,text,text) to beauty_sandbox_worker;

-- Delete private Storage objects as part of retention enforcement, then delete
-- the inline compatibility metadata. The bucket remains private by default.
create or replace function platform_ops.purge_expired_attachments() returns integer
language plpgsql security definer set search_path='' as $$
declare deleted integer:=0; removed integer;
begin
  if to_regclass('storage.objects') is not null then
    delete from storage.objects o using trust_ops.attachments a
      where o.bucket_id='booking-attachments' and a.storage_path=o.name and a.retention_until<=clock_timestamp();
    get diagnostics removed=row_count;
  end if;
  delete from trust_ops.attachments where retention_until<=clock_timestamp();
  get diagnostics deleted=row_count;
  return deleted+coalesce(removed,0);
end $$;
revoke all on function platform_ops.purge_expired_attachments() from public,anon,authenticated,service_role;
grant execute on function platform_ops.purge_expired_attachments() to beauty_sandbox_worker;

-- Storage is private and only exposes an attachment path already authorized by
-- the booking-scoped message participant function. Uploads must go through the
-- server worker, keeping service credentials out of the browser.
do $$ begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists f2_booking_attachment_read on storage.objects';
    execute $policy$
      create policy f2_booking_attachment_read on storage.objects for select to authenticated
      using (bucket_id='booking-attachments' and exists(
        select 1 from trust_ops.attachments a join trust_ops.messages m on m.id=a.id
        where a.storage_path=name and a.retention_until>clock_timestamp()
          and trust_ops.participant(m.booking_id,(select auth.uid())) is not null
      ))
    $policy$;
  end if;
end $$;

create or replace function platform_ops.record_notification_delivery(
  provider_name text, provider_event text, event_kind text, details jsonb, occurred timestamptz default clock_timestamp()
) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; linked uuid;
begin
  select o.id into linked from platform_ops.notification_outbox o
    where (details->>'outbox_id') is not null and (details->>'outbox_id') ~* '^[0-9a-f-]{36}$'
      and o.id=(details->>'outbox_id')::uuid
  union all
  select o.id from platform_ops.notification_outbox o
    where details->>'dedupe_key' is not null and o.dedupe_key=details->>'dedupe_key'
  union all
  select o.id from platform_ops.notification_outbox o
    where details->>'provider_id' is not null and o.provider_id=details->>'provider_id'
  limit 1;
  insert into platform_ops.notification_delivery_events(provider,provider_event_id,event_type,outbox_id,payload,occurred_at)
    values(provider_name,provider_event,event_kind,linked,coalesce(details,'{}'::jsonb),occurred)
    on conflict(provider,provider_event_id) do nothing returning id into result;
  return result;
end $$;
revoke all on function platform_ops.record_notification_delivery(text,text,text,jsonb,timestamptz) from public,anon,authenticated,service_role;
grant execute on function platform_ops.record_notification_delivery(text,text,text,jsonb,timestamptz) to beauty_sandbox_worker;
