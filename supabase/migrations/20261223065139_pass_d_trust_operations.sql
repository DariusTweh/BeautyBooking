create schema trust_ops;
revoke all on schema trust_ops from public, anon, authenticated, service_role;
grant usage on schema trust_ops to authenticated, anon;

create table trust_ops.staff (
  user_id uuid references auth.users on delete cascade,
  role text check (role in ('support','verification','finance')),
  primary key (user_id, role)
);
create table trust_ops.audit (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  subject text not null,
  reason text not null default '',
  created_at timestamptz not null default clock_timestamp()
);
create table trust_ops.verifications (
  business_id uuid references public.businesses on delete cascade,
  kind text check (kind in ('identity','license','insurance')),
  status text not null check (status in ('pending','verified','registered','exempt','declined')),
  check (status not in ('registered','exempt') or kind='license'),
  reference text,
  scope text not null default '',
  expires_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (business_id,kind)
);
create table trust_ops.messages (
  id uuid primary key,
  booking_id uuid not null references public.booking_requests,
  author_id uuid not null,
  author_role text not null check (author_role in ('customer','stylist')),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  attachment uuid,
  created_at timestamptz not null default clock_timestamp()
);
create index trust_messages_booking_idx on trust_ops.messages(booking_id,created_at);
create table trust_ops.reviews (
  booking_id uuid primary key references public.booking_requests,
  business_id uuid not null references public.businesses,
  rating integer not null check (rating between 1 and 5),
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  hidden boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create index trust_reviews_business_idx on trust_ops.reviews(business_id,created_at desc) where not hidden;
create table trust_ops.cases (
  id uuid primary key,
  booking_id uuid references public.booking_requests,
  business_id uuid not null references public.businesses,
  opened_by uuid not null,
  kind text not null check (kind in ('safety','service','impersonation','dispute','refund','attribution')),
  status text not null default 'open' check (status in ('open','review','refund_queued','resolved')),
  outcome text,
  refund_job uuid unique references stripe_sandbox.jobs,
  created_at timestamptz not null default clock_timestamp(),
  check ((booking_id is null) = (kind='impersonation'))
);
create index trust_cases_queue_idx on trust_ops.cases(status,created_at);
create index trust_cases_booking_idx on trust_ops.cases(booking_id);
create index trust_cases_reporter_idx on trust_ops.cases(opened_by,created_at desc);
create unique index trust_one_open_financial_case_kind on trust_ops.cases(booking_id,kind)
  where kind in ('refund','dispute','attribution') and status<>'resolved';
create table trust_ops.case_events (
  id uuid primary key,
  case_id uuid not null references trust_ops.cases,
  actor_id uuid not null,
  actor_role text not null check (actor_role in ('reporter','participant','support','finance')),
  kind text not null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp()
);
create index trust_case_events_idx on trust_ops.case_events(case_id,created_at);
create table trust_ops.notifications (
  recipient uuid,
  event_id uuid,
  topic text not null check (topic in ('message','case')),
  subject uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  primary key (recipient,event_id)
);
create table trust_ops.attribution_exclusions (
  booking_id uuid primary key references public.booking_requests,
  case_id uuid not null references trust_ops.cases
);
do $$
declare item record;
begin
  for item in select tablename from pg_tables where schemaname='trust_ops' loop
    execute format('alter table trust_ops.%I enable row level security',item.tablename);
    execute format('revoke all on trust_ops.%I from public, anon, authenticated, service_role',item.tablename);
  end loop;
end;
$$;

-- Freeze commission rules for each already-created payment agreement.
alter table stripe_sandbox.snapshots add column commission_policy text not null default 'earliest_settled'
  check (commission_policy in ('earliest_settled','final_balance_first'));
alter table stripe_sandbox.snapshots alter column commission_policy set default 'final_balance_first';

create function trust_ops.actor() returns uuid
language plpgsql stable set search_path='' as $$
declare uid uuid:=auth.uid();
begin
  if uid is null or not exists(select 1 from auth.users where id=uid and email_confirmed_at is not null and not is_anonymous) then
    raise exception 'A confirmed account is required.' using errcode='42501';
  end if;
  return uid;
end;
$$;
create function trust_ops.has_role(uid uuid, wanted text) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from trust_ops.staff where user_id=uid and role=wanted);
$$;
create function trust_ops.participant(wanted uuid, uid uuid) returns text
language sql stable set search_path='' as $$
  select case when r.customer_id=uid then 'customer' when b.owner_id=uid then 'stylist' end
  from public.booking_requests r join public.businesses b on b.id=r.business_id where r.id=wanted;
$$;
create function trust_ops.can_read_case(c trust_ops.cases, uid uuid) returns boolean
language sql stable set search_path='' as $$
  select c.opened_by=uid or (c.kind in ('dispute','refund','attribution') and trust_ops.participant(c.booking_id,uid) is not null);
$$;
create function trust_ops.case_is_financial(kind text) returns boolean
language sql immutable set search_path='' as $$
  select kind in ('dispute','refund','attribution');
$$;
create function trust_ops.financial_hold(wanted uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from trust_ops.cases where booking_id=wanted and trust_ops.case_is_financial(kind) and (status in ('open','review') or (status='refund_queued' and not exists(
    select from stripe_sandbox.refunds r where r.job_id=cases.refund_job and r.status='succeeded'))));
$$;
create function trust_ops.exclude_commission(wanted uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from trust_ops.attribution_exclusions where booking_id=wanted);
$$;

-- A booking lock covers case decisions and the worker's final checks. Holds are scoped to the booking.
create function trust_ops.money_lock(wanted uuid) returns void
language sql set search_path='' as $$
  select pg_advisory_xact_lock(hashtextextended(wanted::text, 921043));
$$;
create function trust_ops.notify(who uuid, event uuid, topic text, subject uuid) returns void
language sql set search_path='' as $$
  insert into trust_ops.notifications(recipient,event_id,topic,subject)
  select who,event,topic,subject where who is not null on conflict do nothing;
$$;
create function trust_ops.notify_case(c trust_ops.cases, event uuid, actor uuid) returns void
language plpgsql set search_path='' as $$
declare r record;
begin
  if c.opened_by<>actor then perform trust_ops.notify(c.opened_by,event,'case',c.id); end if;
  if trust_ops.case_is_financial(c.kind) then
    select b.owner_id, br.customer_id into r from public.booking_requests br
    join public.businesses b on b.id=br.business_id where br.id=c.booking_id;
    if r.customer_id<>actor then perform trust_ops.notify(r.customer_id,event,'case',c.id); end if;
    if r.owner_id<>actor then perform trust_ops.notify(r.owner_id,event,'case',c.id); end if;
  end if;
end;
$$;
create function trust_ops.check_text(body text, limit_chars integer) returns text
language plpgsql immutable set search_path='' as $$
begin
  if body is null or char_length(btrim(body)) not between 1 and limit_chars then
    raise exception 'Enter a valid description.' using errcode='22023';
  end if;
  return btrim(body);
end;
$$;
create function trust_ops.case_state(c trust_ops.cases) returns text
language sql stable set search_path='' as $$
  select case
    when c.status='refund_queued' and exists(select from stripe_sandbox.refunds f where f.job_id=c.refund_job and f.status='succeeded') then 'refunded'
    when c.status='refund_queued' and (
      exists(select from stripe_sandbox.jobs j where j.id=c.refund_job and j.status='review')
      or exists(select from stripe_sandbox.refunds f where f.job_id=c.refund_job and f.status in ('failed','canceled','review'))
    ) then 'refund_needs_review'
    else c.status end;
$$;
create function trust_ops.verification_state(v trust_ops.verifications) returns text
language sql stable set search_path='' as $$
  select case when v.expires_at<=now() and v.status in ('verified','registered','exempt') then 'expired' else v.status end;
$$;

-- Provider eligibility is separate from professional verification and is never presented as a public badge.
create function trust_ops.sandbox_readiness(wanted uuid) returns text
language sql stable set search_path='' as $$
 select case when b.status='suspended' or s.paused_reason is not null then 'restricted'
   when s.active then 'sandbox_ready' else 'not_connected' end
 from public.businesses b left join stripe_sandbox.sellers s on s.business_id=b.id where b.id=wanted;
$$;

alter table stripe_sandbox.refunds add column recorded_at timestamptz not null default clock_timestamp();
alter table stripe_sandbox.disputes add column recorded_at timestamptz not null default clock_timestamp();

create function trust_ops.timeline(wanted uuid) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.at,x.kind,x.status),'[]'::jsonb) from (
   select e.created_at as at,e.kind,e.new_status::text as status,null::integer as cents
     from public.booking_events e where e.request_id=wanted
   union all
   select c.recorded_at,'capture',c.disposition,c.gross from stripe_sandbox.charges c where c.booking_id=wanted
   union all
   select j.created_at,'refund_requested',j.status,(j.input->>'amount')::integer from stripe_sandbox.jobs j
      join stripe_sandbox.charges c on c.id=j.input->>'charge' where c.booking_id=wanted and j.operation='refund'
   union all
   select f.recorded_at,'refund',f.status,f.amount from stripe_sandbox.refunds f
      join stripe_sandbox.charges c on c.id=f.charge_id where c.booking_id=wanted
   union all
   select d.recorded_at,'chargeback',d.status,d.amount from stripe_sandbox.disputes d
      join stripe_sandbox.charges c on c.id=d.charge_id where c.booking_id=wanted
 ) x;
$$;


create table trust_ops.attachments (
  id uuid primary key references trust_ops.messages,
  content_type text not null check (content_type in ('image/png','image/jpeg')),
  content bytea not null check (octet_length(content) between 12 and 204800)
);
alter table trust_ops.attachments enable row level security;
revoke all on trust_ops.attachments from public, anon, authenticated, service_role;

create function trust_ops.read(scope text, target text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid; wanted uuid; business uuid; permission text; c trust_ops.cases; value jsonb;
begin
  if scope='profile' then
    select b.id into business from public.businesses b where b.slug=target and b.status='published' and b.visibility<>'invite_only';
    if business is null then return null; end if;
    return jsonb_build_object(
      'statuses',coalesce((select jsonb_object_agg(v.kind,jsonb_build_object('status',trust_ops.verification_state(v),
        'scope',case when trust_ops.verification_state(v) in ('verified','registered','exempt') then v.scope else '' end))
        from trust_ops.verifications v where v.business_id=business),'{}'::jsonb),
      'reviews',coalesce((select jsonb_agg(to_jsonb(r)) from (
        select rating,body,created_at from trust_ops.reviews where business_id=business and not hidden order by created_at desc limit 30
      ) r),'[]'::jsonb));
  end if;

  uid:=trust_ops.actor();
  if scope not in ('staff','queue','notices') then wanted:=target::uuid; end if;
  if scope='staff' then
    return coalesce((select jsonb_agg(role) from trust_ops.staff where user_id=uid),'[]'::jsonb);
  elsif scope='notices' then
    return coalesce((select jsonb_agg(to_jsonb(n)) from (
      select event_id,topic,subject,created_at,read_at,
        case when topic='message' then trust_ops.participant(subject,uid) end as booking_role
      from trust_ops.notifications where recipient=uid
      order by read_at nulls first,created_at desc limit 35
    ) n),'[]'::jsonb);
  elsif scope='booking' then
    permission:=trust_ops.participant(wanted,uid);
    if permission is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
    return jsonb_build_object(
      'role',permission,
      'canReview',permission='customer' and exists(select from public.booking_requests where id=wanted and status='completed')
        and not exists(select from trust_ops.reviews where booking_id=wanted),
      'messages',coalesce((select jsonb_agg(to_jsonb(m) order by m.created_at,m.id) from (
        select id,author_role,body,attachment,created_at from trust_ops.messages where booking_id=wanted order by created_at desc,id desc limit 100
      ) m),'[]'::jsonb),
      'cases',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'kind',d.kind,'status',trust_ops.case_state(d))
        order by d.created_at desc) from trust_ops.cases d where d.booking_id=wanted and trust_ops.can_read_case(d,uid)),'[]'::jsonb),
      'timeline',trust_ops.timeline(wanted));
  elsif scope='attachment' then
    select jsonb_build_object('type',a.content_type,'content',encode(a.content,'base64')) into value
    from trust_ops.attachments a join trust_ops.messages m on m.id=a.id where a.id=wanted and trust_ops.participant(m.booking_id,uid) is not null;
    return value;
  elsif scope='professional' then
    if not exists(select from public.businesses where id=wanted and owner_id=uid) then
      raise exception 'Professional access required.' using errcode='42501';
    end if;
    return jsonb_build_object('readiness',trust_ops.sandbox_readiness(wanted),
      'pauseReason',(select paused_reason from stripe_sandbox.sellers where business_id=wanted),
      'providerRestrictions',coalesce((select jsonb_agg(to_jsonb(x)) from (
        select distinct ch.booking_id as booking,
          case when exists(select from stripe_sandbox.disputes d where d.charge_id=ch.id and d.status not in ('won','warning_closed'))
            then 'Stripe reported a chargeback' else 'A refund reduced available earnings' end as reason
        from stripe_sandbox.charges ch join public.booking_requests b on b.id=ch.booking_id
        where b.business_id=wanted and ch.disposition='accepted' and (ch.external_refunded>0 or exists(
          select from stripe_sandbox.disputes d where d.charge_id=ch.id and d.status not in ('won','warning_closed')))
        limit 30
      ) x),'[]'::jsonb),
      'restrictedCases',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'booking',c.booking_id,
        'status',trust_ops.case_state(c))) from trust_ops.cases c where c.business_id=wanted
        and trust_ops.case_is_financial(c.kind) and c.status<>'resolved' and trust_ops.case_state(c)<>'refunded'),'[]'::jsonb),
      'checks',coalesce((select jsonb_agg(jsonb_build_object('kind',v.kind,'status',trust_ops.verification_state(v),'scope',v.scope))
        from trust_ops.verifications v where v.business_id=wanted),'[]'::jsonb));
  elsif scope='case' or scope='staff_case' then
    select * into c from trust_ops.cases where id=wanted;
    if c.id is null then return null; end if;
    if scope='staff_case' then
      if not (trust_ops.has_role(uid,'support') or (trust_ops.case_is_financial(c.kind) and trust_ops.has_role(uid,'finance'))) then
        raise exception 'Staff access required.' using errcode='42501';
      end if;
      insert into trust_ops.audit(actor_id,action,subject) values(uid,'case_view',wanted::text);
    elsif not trust_ops.can_read_case(c,uid) then
      raise exception 'Case unavailable.' using errcode='42501';
    end if;
    return jsonb_build_object('id',c.id,'kind',c.kind,'status',trust_ops.case_state(c),'outcome',c.outcome,'booking',c.booking_id,
      'businessName',(select name from public.businesses where id=c.business_id),
      'canDecide',scope='staff_case' and case when trust_ops.case_is_financial(c.kind) then trust_ops.has_role(uid,'finance')
        else trust_ops.has_role(uid,'support') end,
      'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at,e.id) from (
        select id,actor_role,kind,body,created_at from trust_ops.case_events where case_id=c.id order by created_at desc,id desc limit 100
      ) e),'[]'::jsonb),
      'timeline',coalesce(trust_ops.timeline(c.booking_id),'[]'::jsonb),
      'refundable',case when scope='staff_case' and trust_ops.has_role(uid,'finance') and c.kind in ('refund','dispute') then coalesce((
       select jsonb_agg(jsonb_build_object('id',ch.id,'phase',ch.phase,'remaining',ch.gross-ch.external_refunded))
       from stripe_sandbox.charges ch where ch.booking_id=c.booking_id and ch.disposition='accepted' and ch.external_refunded<ch.gross
       and not exists(select from stripe_sandbox.jobs j where j.operation='refund' and j.input->>'charge'=ch.id)
       and not exists(select from stripe_sandbox.disputes d where d.charge_id=ch.id and d.status not in ('won','warning_closed'))
      ),'[]'::jsonb) else '[]'::jsonb end);
  elsif scope='queue' then
    if not exists(select from trust_ops.staff where user_id=uid) then
      raise exception 'Staff access required.' using errcode='42501';
    end if;
    insert into trust_ops.audit(actor_id,action,subject) values(uid,'queue_view','trust');
    return jsonb_build_object(
      'cases',coalesce((select jsonb_agg(to_jsonb(x)) from (
        select c.id,c.kind,trust_ops.case_state(c) as status,c.created_at,b.name as business_name
        from trust_ops.cases c join public.businesses b on b.id=c.business_id
        where trust_ops.has_role(uid,'support') or (trust_ops.case_is_financial(c.kind) and trust_ops.has_role(uid,'finance'))
        order by (trust_ops.case_state(c) in ('resolved','refunded')),c.created_at desc limit 75
      ) x),'[]'::jsonb),
      'checks',coalesce((select jsonb_agg(to_jsonb(x)) from (
        select v.business_id,b.name as business_name,v.kind,trust_ops.verification_state(v) as status,v.reference,v.scope
        from trust_ops.verifications v join public.businesses b on b.id=v.business_id
        where trust_ops.has_role(uid,'verification') order by (v.status<>'pending'),v.updated_at desc limit 75
      ) x),'[]'::jsonb),
      'audit',coalesce((select jsonb_agg(to_jsonb(x)) from (
        select id,action,subject,reason,created_at as at from trust_ops.audit where actor_id=uid order by id desc limit 30
      ) x),'[]'::jsonb));
  end if;
  raise exception 'Unknown request.' using errcode='22023';
end;
$$;

create function trust_ops.write(command text, payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid:=trust_ops.actor(); wanted uuid;
  operation uuid:=(payload->>'operation')::uuid;
  requested_kind text:=payload->>'kind'; body text; role_name text; decision text:=payload->>'outcome';
  r record; c trust_ops.cases; charge stripe_sandbox.charges; job uuid; cents integer; content bytea;
begin
  if command='impersonation' then
    select id into wanted from public.businesses where slug=payload->>'target' and status='published' and visibility<>'invite_only';
  else
    wanted:=(payload->>'target')::uuid;
  end if;
  if operation is null or wanted is null then raise exception 'Request identifier required.' using errcode='22023'; end if;
  if command='notice_read' then
    update trust_ops.notifications set read_at=coalesce(read_at,clock_timestamp()) where recipient=uid and event_id=wanted;
    return wanted;
  elsif command in ('message','review','report') then
    role_name:=trust_ops.participant(wanted,uid);
    if role_name is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
    select br.*,b.owner_id into r from public.booking_requests br join public.businesses b on b.id=br.business_id where br.id=wanted;
    body:=trust_ops.check_text(payload->>'body',case when command='review' then 1000 else 2000 end);
    if command='message' then
      if payload ? 'content' then
        content:=decode(payload->>'content','base64');
        if octet_length(content) not between 12 and 204800 or not coalesce(
          (payload->>'mime'='image/png' and substring(content for 8)=decode('89504e470d0a1a0a','hex')) or
          (payload->>'mime'='image/jpeg' and substring(content for 3)=decode('ffd8ff','hex')),false) then
          raise exception 'Attach a PNG or JPEG up to 200 KB.' using errcode='22023';
        end if;
      end if;
      insert into trust_ops.messages(id,booking_id,author_id,author_role,body,attachment)
        values(operation,wanted,uid,role_name,body,case when content is not null then operation end) on conflict do nothing;
      if found then
        if content is not null then insert into trust_ops.attachments values(operation,payload->>'mime',content); end if;
        perform trust_ops.notify(case when role_name='customer' then r.owner_id else r.customer_id end,operation,'message',wanted);
      end if;
      return operation;
    elsif command='review' then
      if role_name<>'customer' or r.status<>'completed' or not exists (
        select from public.booking_events where request_id=wanted and kind='completed'
      ) then raise exception 'Only the customer of a completed booking may review.' using errcode='42501'; end if;
      insert into trust_ops.reviews(booking_id,business_id,rating,body) values(wanted,r.business_id,(payload->>'rating')::integer,body);
      return wanted;
    else
      if requested_kind is null or requested_kind not in ('safety','service','dispute','refund','attribution') then
        raise exception 'Select a report type.' using errcode='22023';
      end if;
      if requested_kind='attribution' and role_name<>'stylist' then
        raise exception 'Attribution appeals belong to the professional.' using errcode='42501';
      end if;
      if trust_ops.case_is_financial(requested_kind) then perform trust_ops.money_lock(wanted); end if;
      insert into trust_ops.cases(id,booking_id,business_id,opened_by,kind)
        values(operation,wanted,r.business_id,uid,requested_kind) on conflict (id) do nothing returning * into c;
      if c.id is not null then
        insert into trust_ops.case_events(id,case_id,actor_id,actor_role,kind,body)
          values(operation,c.id,uid,'reporter','opened',body);
        perform trust_ops.notify(uid,operation,'case',c.id);
        perform trust_ops.notify_case(c,operation,uid);
      end if;
      return operation;
    end if;
  elsif command='impersonation' then
    if not exists(select from public.businesses where id=wanted and status='published' and visibility<>'invite_only') then
      raise exception 'Profile unavailable.' using errcode='42501';
    end if;
    insert into trust_ops.cases(id,business_id,opened_by,kind) values(operation,wanted,uid,'impersonation') on conflict do nothing;
    if found then
      insert into trust_ops.case_events(id,case_id,actor_id,actor_role,kind,body)
        values(operation,operation,uid,'reporter','opened',trust_ops.check_text(payload->>'body',2000));
      perform trust_ops.notify(uid,operation,'case',operation);
    end if;
    return operation;
  elsif command='verification_request' then
    if not exists(select from public.businesses where id=wanted and owner_id=uid) then
      raise exception 'Professional access required.' using errcode='42501';
    end if;
    if requested_kind is null or requested_kind not in ('identity','license','insurance') then raise exception 'Unknown check.' using errcode='22023'; end if;
    insert into trust_ops.verifications(business_id,kind,status,reference)
      values(wanted,requested_kind,'pending',trust_ops.check_text(payload->>'body',180)) on conflict (business_id,kind) do update
        set status='pending',reference=excluded.reference,scope='',expires_at=null,updated_at=clock_timestamp()
        where trust_ops.verifications.status in ('pending','declined') or trust_ops.verifications.expires_at<=now();
    return wanted;
  elsif command='verification_decide' then
    if not trust_ops.has_role(uid,'verification') then raise exception 'Verification role required.' using errcode='42501'; end if;
    if exists(select from public.businesses where id=wanted and owner_id=uid) then
      raise exception 'Review your own profile through another reviewer.' using errcode='42501';
    end if;
    if decision is null or decision not in ('verified','registered','exempt','declined')
      or (decision in ('registered','exempt') and requested_kind<>'license') then
      raise exception 'Invalid decision.' using errcode='22023';
    end if;
    body:=trust_ops.check_text(payload->>'body',500);
    if requested_kind in ('insurance','license') and decision<>'declined' then
      perform trust_ops.check_text(payload->>'scope',180);
      if requested_kind='insurance' and coalesce((payload->>'expires')::date,current_date)<=current_date then
        raise exception 'Insurance verification requires a future expiry.' using errcode='22023';
      end if;
    end if;
    update trust_ops.verifications set status=decision,scope=coalesce(payload->>'scope',''),
      expires_at=nullif(payload->>'expires','')::date,updated_at=clock_timestamp() where business_id=wanted and verifications.kind=requested_kind and status='pending';
    if not found then raise exception 'No pending verification.' using errcode='22023'; end if;
    insert into trust_ops.audit(actor_id,action,subject,reason)
      values(uid,'verification_'||requested_kind||'_'||decision,wanted::text,body);
    return wanted;
  elsif command='case_evidence' or command='case_decide' then
    select * into c from trust_ops.cases where id=wanted;
    if c.id is null then raise exception 'Case unavailable.' using errcode='42501'; end if;
    if trust_ops.case_is_financial(c.kind) then perform trust_ops.money_lock(c.booking_id); end if;
    select * into c from trust_ops.cases where id=wanted for update;
    if exists(select from trust_ops.case_events where id=operation and case_id=c.id and actor_id=uid) then return wanted; end if;
    if c.status='resolved' or trust_ops.case_state(c)='refunded' then raise exception 'This case has been closed.' using errcode='22023'; end if;
    body:=trust_ops.check_text(payload->>'body',2000);
    if command='case_evidence' then
      if not trust_ops.can_read_case(c,uid) then raise exception 'Case unavailable.' using errcode='42501'; end if;
      insert into trust_ops.case_events values(operation,c.id,uid,case when c.opened_by=uid then 'reporter' else 'participant' end,'evidence',body,clock_timestamp());
    else
      role_name:=case when trust_ops.case_is_financial(c.kind) then 'finance' else 'support' end;
      if not trust_ops.has_role(uid,role_name) or trust_ops.can_read_case(c,uid) then
        raise exception 'An independent authorized reviewer is required.' using errcode='42501';
      end if;
      if decision='refund' and c.kind in ('dispute','refund') and c.status in ('open','review') then
        select * into charge from stripe_sandbox.charges where booking_id=c.booking_id and id=payload->>'charge'
          and disposition='accepted' and currency='usd' for update;
        cents:=(payload->>'cents')::integer;
        if charge.id is null or cents is null or cents<1 or cents>charge.gross-charge.external_refunded
          or exists(select from stripe_sandbox.jobs j where j.operation='refund' and j.input->>'charge'=charge.id)
          or exists(select from stripe_sandbox.disputes d where d.charge_id=charge.id and d.status not in ('won','warning_closed')) then
          raise exception 'Refund unavailable or already requested.' using errcode='22023';
        end if;
        insert into stripe_sandbox.jobs(operation,operation_key,input) values('refund','refund:'||charge.id,
          jsonb_build_object('charge',charge.id,'amount',cents,'reason','human_case_refund','case',c.id)) returning id into job;
        update trust_ops.cases set status='refund_queued',outcome='refund_approved',refund_job=job where id=c.id;
      elsif decision='exclude_attribution' and c.kind='attribution' and c.status in ('open','review') then
        if exists(select from stripe_sandbox.charges ch join stripe_sandbox.transfers t on t.charge_id=ch.id
          where ch.booking_id=c.booking_id and t.commission>0) then
          raise exception 'Collected or reserved commission requires a separate financial reconciliation.' using errcode='22023';
        end if;
        insert into trust_ops.attribution_exclusions values(c.booking_id,c.id) on conflict do nothing;
        update trust_ops.cases set status='resolved',outcome='attribution_excluded' where id=c.id;
      elsif decision='review' and c.status='open' then
        update trust_ops.cases set status='review' where id=c.id;
      elsif decision='resolve' and (c.status in ('open','review') or trust_ops.case_state(c)='refund_needs_review') then
        update trust_ops.cases set status='resolved',outcome='review_completed' where id=c.id;
      else
        raise exception 'Decision unavailable for this case.' using errcode='22023';
      end if;
      insert into trust_ops.case_events values(operation,c.id,uid,role_name,decision,body,clock_timestamp());
      insert into trust_ops.audit(actor_id,action,subject,reason) values(uid,'case_'||decision,c.id::text,body);
    end if;
    perform trust_ops.notify_case(c,operation,uid);
    return wanted;
  end if;
  raise exception 'Unknown command.' using errcode='22023';
end;
$$;

revoke execute on all functions in schema trust_ops from public,anon,authenticated,service_role;
grant execute on function trust_ops.read(text,text) to anon,authenticated;
grant execute on function trust_ops.write(text,jsonb) to authenticated;
create function public.trust_read(scope text,target text default null) returns jsonb
language sql set search_path='' as $$ select trust_ops.read(scope,target) $$;
create function public.trust_write(command text,payload jsonb) returns uuid
language sql set search_path='' as $$ select trust_ops.write(command,payload) $$;
revoke execute on function public.trust_read(text,text),public.trust_write(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.trust_read(text,text) to anon,authenticated;
grant execute on function public.trust_write(text,jsonb) to authenticated;

grant usage on schema trust_ops to beauty_sandbox_worker;
grant execute on function trust_ops.financial_hold(uuid),trust_ops.exclude_commission(uuid),trust_ops.money_lock(uuid)
  to beauty_sandbox_worker;

create function stripe_sandbox.checkout_context(wanted uuid, customer uuid) returns table(business_id uuid)
language sql stable security definer set search_path='' as $$
  select r.business_id from public.booking_requests r join public.businesses b on b.id=r.business_id
  where r.id=wanted and r.customer_id=customer and b.status<>'suspended';
$$;
revoke execute on function stripe_sandbox.checkout_context(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function stripe_sandbox.checkout_context(uuid,uuid) to beauty_sandbox_worker;
