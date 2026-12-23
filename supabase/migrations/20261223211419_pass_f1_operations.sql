-- Pass F1: deployment-safe operations, notification outbox, human finance review,
-- and attachment retention metadata. Live payments remain explicitly disabled.
create schema if not exists platform_ops;
revoke all on schema platform_ops from public, anon, authenticated, service_role;
grant usage on schema platform_ops to authenticated;

create table platform_ops.notification_preferences (
  user_id uuid primary key references auth.users on delete cascade,
  email_enabled boolean not null default true,
  sms_enabled boolean not null default false,
  sms_consent_at timestamptz,
  sms_opted_out_at timestamptz,
  phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\\+[1-9][0-9]{7,14}$'),
  updated_at timestamptz not null default clock_timestamp(),
  check (sms_enabled=false or (sms_consent_at is not null and sms_opted_out_at is null)),
  check (sms_opted_out_at is null or sms_enabled=false)
);

create table platform_ops.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  recipient uuid not null references auth.users on delete cascade,
  channel text not null check (channel in ('email','sms')),
  purpose text not null check (purpose in ('confirmation','cancellation','reschedule','modification','payment_status','finance_review')),
  dedupe_key text not null unique check (char_length(dedupe_key) between 1 and 240),
  payload jsonb not null check (jsonb_typeof(payload)='object'),
  status text not null default 'queued' check (status in ('queued','sending','sent','failed','opted_out')),
  attempts integer not null default 0 check (attempts>=0),
  next_attempt_at timestamptz not null default clock_timestamp(),
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index notification_outbox_ready on platform_ops.notification_outbox(next_attempt_at,created_at)
  where status in ('queued','failed');

create or replace function platform_ops.current_actor() returns uuid
language plpgsql stable set search_path='' as $$
declare uid uuid:=auth.uid();
begin
  if uid is null or not exists(select from auth.users where id=uid and email_confirmed_at is not null and not is_anonymous) then
    raise exception 'A confirmed account is required.' using errcode='42501';
  end if;
  return uid;
end $$;

create or replace function platform_ops.enqueue_notification(
  who uuid, channel_name text, notification_purpose text, dedupe text, details jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid; sms_enabled boolean:=false; sms_opted_out boolean:=false; enabled boolean:=true;
begin
  if who is null or details is null or jsonb_typeof(details)<>'object' then return null; end if;
  select coalesce(email_enabled,true), coalesce(sms_enabled,false), coalesce(sms_opted_out_at is not null,false)
    into enabled, sms_enabled, sms_opted_out from platform_ops.notification_preferences where user_id=who;
  if channel_name='email' and not enabled then
    return null;
  end if;
  if channel_name='sms' and (sms_opted_out or not sms_enabled or not exists(select from platform_ops.notification_preferences p
      where p.user_id=who and p.sms_enabled and p.sms_consent_at is not null and p.sms_opted_out_at is null and p.phone_e164 is not null)) then
    insert into platform_ops.notification_outbox(recipient,channel,purpose,dedupe_key,payload,status,last_error)
      values(who,channel_name,notification_purpose,dedupe,details,'opted_out','SMS consent or phone is missing')
      on conflict (dedupe_key) do nothing returning id into result;
    return result;
  end if;
  insert into platform_ops.notification_outbox(recipient,channel,purpose,dedupe_key,payload)
    values(who,channel_name,notification_purpose,dedupe,details)
    on conflict (dedupe_key) do nothing returning id into result;
  return result;
end $$;
revoke all on function platform_ops.enqueue_notification(uuid,text,text,text,jsonb) from public,anon,authenticated,service_role;

create or replace function platform_ops.booking_event_notify() returns trigger
language plpgsql security definer set search_path='' as $$
declare customer uuid; stylist uuid; purpose text;
begin
  purpose:=case new.kind
    when 'accepted' then 'confirmation'
    when 'cancelled' then 'cancellation'
    when 'rescheduled' then 'reschedule'
    when 'reschedule_offered' then 'reschedule'
    when 'reschedule_rejected' then 'reschedule'
    when 'quoted' then 'modification'
    else null end;
  if purpose is null then return new; end if;
  select r.customer_id,b.owner_id into customer,stylist
    from public.booking_requests r join public.businesses b on b.id=r.business_id where r.id=new.request_id;
  perform platform_ops.enqueue_notification(customer,'email',purpose,'booking-event:'||new.id::text||':customer',
    jsonb_build_object('booking_id',new.request_id,'event_id',new.id,'kind',new.kind));
  perform platform_ops.enqueue_notification(stylist,'email',purpose,'booking-event:'||new.id::text||':stylist',
    jsonb_build_object('booking_id',new.request_id,'event_id',new.id,'kind',new.kind));
  return new;
end $$;
create trigger f1_booking_event_notify after insert on public.booking_events
  for each row execute function platform_ops.booking_event_notify();

create or replace function platform_ops.group_event_notify() returns trigger
language plpgsql security definer set search_path='' as $$
declare stylist uuid; purpose text;
begin
  purpose:=case when new.status='confirmed' and old.status is distinct from new.status then 'confirmation'
    when new.status='cancelled' and old.status is distinct from new.status then 'cancellation'
    when new.revision is distinct from old.revision then 'modification'
    else null end;
  if purpose is null then return new; end if;
  select owner_id into stylist from public.businesses where id=new.business_id;
  perform platform_ops.enqueue_notification(new.organizer_id,'email',purpose,'group-event:'||new.id::text||':'||new.revision::text||':organizer',
    jsonb_build_object('group_event_id',new.id,'status',new.status,'revision',new.revision));
  perform platform_ops.enqueue_notification(stylist,'email',purpose,'group-event:'||new.id::text||':'||new.revision::text||':stylist',
    jsonb_build_object('group_event_id',new.id,'status',new.status,'revision',new.revision));
  return new;
end $$;
create trigger f1_group_event_notify after update on group_ops.events
  for each row execute function platform_ops.group_event_notify();

-- Finance actions are requests until a finance staff member explicitly decides.
create table platform_ops.finance_reviews (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references group_ops.events,
  subject_kind text not null check(subject_kind in ('group_refund','group_adjustment','post_transfer_adjustment')),
  subject_id text not null,
  requested_by uuid not null references auth.users,
  requested_cents integer not null check(requested_cents>=0),
  reason text not null check(char_length(btrim(reason)) between 1 and 2000),
  status text not null default 'pending' check(status in ('pending','approved','rejected','applied')),
  decision_by uuid references auth.users,
  decision_at timestamptz,
  decision_note text,
  created_at timestamptz not null default clock_timestamp(),
  unique(event_id,subject_kind,subject_id,status)
);
create table platform_ops.finance_review_events (
  id bigint generated always as identity primary key,
  review_id uuid not null references platform_ops.finance_reviews on delete cascade,
  actor_id uuid not null references auth.users,
  action text not null check(action in ('submitted','approved','rejected','applied')),
  note text not null default '',
  created_at timestamptz not null default clock_timestamp()
);
alter table platform_ops.finance_reviews enable row level security;
alter table platform_ops.finance_review_events enable row level security;

create or replace function platform_ops.submit_finance_review(
  wanted uuid, subject_kind text, subject_ref text, cents integer, note text
) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=platform_ops.current_actor(); result uuid; allowed boolean;
begin
  select (e.organizer_id=actor or b.owner_id=actor or trust_ops.has_role(actor,'support') or trust_ops.has_role(actor,'finance'))
    into allowed from group_ops.events e join public.businesses b on b.id=e.business_id where e.id=wanted;
  if not coalesce(allowed,false) then raise exception 'You cannot submit this finance review.' using errcode='42501'; end if;
  insert into platform_ops.finance_reviews(event_id,subject_kind,subject_id,requested_by,requested_cents,reason)
    values(wanted,subject_kind,subject_ref,cents,note) returning id into result;
  insert into platform_ops.finance_review_events(review_id,actor_id,action,note) values(result,actor,'submitted',note);
  perform platform_ops.enqueue_notification(u.user_id,'email','finance_review','finance-review:'||result::text,
    jsonb_build_object('review_id',result,'event_id',wanted,'status','pending'))
    from trust_ops.staff u where u.role='finance';
  return result;
end $$;
revoke all on function platform_ops.submit_finance_review(uuid,text,text,integer,text) from public,anon,authenticated,service_role;
grant execute on function platform_ops.submit_finance_review(uuid,text,text,integer,text) to authenticated;

create or replace function platform_ops.decide_finance_review(wanted uuid, approve boolean, note text)
returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=platform_ops.current_actor(); current platform_ops.finance_reviews; next_state text;
begin
  if not trust_ops.has_role(actor,'finance') then raise exception 'Finance staff authorization is required.' using errcode='42501'; end if;
  select * into current from platform_ops.finance_reviews where id=wanted for update;
  if current.id is null or current.status<>'pending' then raise exception 'This review is not pending.' using errcode='22023'; end if;
  next_state:=case when approve then 'approved' else 'rejected' end;
  update platform_ops.finance_reviews set status=next_state,decision_by=actor,decision_at=clock_timestamp(),decision_note=note where id=wanted;
  insert into platform_ops.finance_review_events(review_id,actor_id,action,note) values(wanted,actor,next_state,note);
  perform platform_ops.enqueue_notification(current.requested_by,'email','finance_review','finance-review-decision:'||wanted::text,
    jsonb_build_object('review_id',wanted,'event_id',current.event_id,'status',next_state));
  insert into trust_ops.audit(actor_id,action,subject,reason) values(actor,'finance_review_decision',wanted::text,note);
  return next_state;
end $$;
revoke all on function platform_ops.decide_finance_review(uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function platform_ops.decide_finance_review(uuid,boolean,text) to authenticated;

-- Inline attachments stay supported for local compatibility, while production
-- gets retention metadata and a private Storage bucket for the migration path.
alter table trust_ops.attachments add column if not exists sha256 bytea;
alter table trust_ops.attachments add column if not exists retention_until timestamptz not null default (clock_timestamp()+interval '365 days');
alter table trust_ops.attachments add column if not exists storage_path text;
create or replace function trust_ops.attachment_metadata() returns trigger language plpgsql set search_path='' as $$
begin
  new.sha256:=extensions.digest(new.content,'sha256');
  if new.retention_until is null then new.retention_until:=clock_timestamp()+interval '365 days'; end if;
  if new.retention_until>clock_timestamp()+interval '730 days' then raise exception 'Attachment retention exceeds policy.' using errcode='22023'; end if;
  return new;
end $$;
drop trigger if exists f1_attachment_metadata on trust_ops.attachments;
create trigger f1_attachment_metadata before insert or update on trust_ops.attachments
  for each row execute function trust_ops.attachment_metadata();
create or replace function platform_ops.purge_expired_attachments() returns integer
language plpgsql security definer set search_path='' as $$
declare deleted integer;
begin
  delete from trust_ops.attachments where retention_until<=clock_timestamp();
  get diagnostics deleted=row_count;
  return deleted;
end $$;
revoke all on function platform_ops.purge_expired_attachments() from public,anon,authenticated,service_role;

do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
      values('booking-attachments','booking-attachments',false,2097152,array['image/png','image/jpeg'])
      on conflict(id) do update set public=false,file_size_limit=2097152,allowed_mime_types=excluded.allowed_mime_types;
  end if;
end $$;

do $$ declare item record; begin
  for item in select tablename from pg_tables where schemaname='platform_ops' loop
    execute format('alter table platform_ops.%I enable row level security',item.tablename);
    execute format('revoke all on platform_ops.%I from public,anon,authenticated,service_role',item.tablename);
  end loop;
end $$;
