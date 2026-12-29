alter table trust_ops.staff drop constraint staff_role_check,
  add constraint staff_role_check check(role in ('support','finance','verification','analyst'));
alter table trust_ops.cases add column assigned_staff uuid references auth.users,
  add column priority text not null default 'normal' check(priority in ('low','normal','high','urgent')),
  add column review_topic text check(review_topic in ('late_fee'));

create index audit_case_subject_idx on trust_ops.audit(subject,id desc);

create table trust_ops.case_internal_notes (
  id uuid primary key,
  case_id uuid not null references trust_ops.cases,
  author_id uuid not null references auth.users,
  body text not null check(char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp()
);
alter table trust_ops.case_internal_notes enable row level security;
revoke all on trust_ops.case_internal_notes from public,anon,authenticated,service_role;

create function trust_ops.case_operator(viewer uuid, kind text) returns boolean
language sql stable set search_path='' as $$
  select case when trust_ops.case_is_financial(kind) then trust_ops.has_role(viewer,'finance')
    else trust_ops.has_role(viewer,'support') end;
$$;

create function public.favored_hq_case_work(wanted uuid, operation uuid, command text, value text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=trust_ops.actor(); target trust_ops.cases;
begin
  select * into target from trust_ops.cases where id=wanted for update;
  if target.id is null or not (trust_ops.has_role(uid,'support') or trust_ops.case_operator(uid,target.kind))
    then raise exception 'Case unavailable.' using errcode='42501'; end if;
  if command is distinct from 'read' then
    if not trust_ops.case_operator(uid,target.kind) or target.status='resolved' or trust_ops.can_read_case(target,uid)
      then raise exception 'Case operation unavailable.' using errcode='42501'; end if;
    case command
    when 'assign' then
      if target.assigned_staff is not null and target.assigned_staff<>uid
        then raise exception 'Case is assigned to another reviewer.' using errcode='22023'; end if;
      update trust_ops.cases set assigned_staff=uid where id=wanted returning * into target;
    when 'unassign' then
      if target.assigned_staff is distinct from uid then raise exception 'Case assignment unavailable.' using errcode='42501'; end if;
      update trust_ops.cases set assigned_staff=null where id=wanted returning * into target;
    when 'priority' then
      if value is null or value not in ('low','normal','high','urgent') then raise exception 'Invalid priority.' using errcode='22023'; end if;
      update trust_ops.cases set priority=value where id=wanted returning * into target;
    when 'note' then
      insert into trust_ops.case_internal_notes(id,case_id,author_id,body)
        values(operation,wanted,uid,trust_ops.check_text(value,2000)) on conflict(id) do nothing;
    else raise exception 'Invalid case operation.' using errcode='22023';
    end case;
    insert into trust_ops.audit(actor_id,action,subject,reason)
      values(uid,'case_'||command,wanted::text,case when command='priority' then value else '' end);
  end if;
  return jsonb_build_object('assigned',target.assigned_staff is not null,'mine',coalesce(target.assigned_staff=uid,false),
    'priority',target.priority,'topic',target.review_topic,'canChange',trust_ops.case_operator(uid,target.kind) and target.status<>'resolved' and not trust_ops.can_read_case(target,uid),
    'notes',case when trust_ops.case_operator(uid,target.kind) and not trust_ops.can_read_case(target,uid) then coalesce((
      select jsonb_agg(jsonb_build_object('id',n.id,'body',n.body,'at',n.created_at) order by n.created_at)
      from (select id,body,created_at from trust_ops.case_internal_notes where case_id=wanted order by created_at desc limit 30) n
    ),'[]'::jsonb) else '[]'::jsonb end,
    'activity',case when trust_ops.case_operator(uid,target.kind) and not trust_ops.can_read_case(target,uid) then coalesce((
      select jsonb_agg(jsonb_build_object('id',a.id,'action',a.action,'at',a.created_at,'mine',coalesce(a.actor_id=uid,false))
        order by a.id desc)
      from (select id,action,created_at,actor_id from trust_ops.audit where subject=wanted::text
        and action in ('case_assign','case_unassign','case_priority','case_note','case_review','case_resolve',
          'case_refund','case_exclude_attribution') order by id desc limit 30) a
    ),'[]'::jsonb) else '[]'::jsonb end);
end $$;

create function public.favored_hq_operations(scope text, search text default null, platform_account text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=trust_ops.actor(); wanted uuid; output jsonb; finance boolean:=trust_ops.has_role(uid,'finance');
  support boolean:=trust_ops.has_role(uid,'support');
begin
  if scope='health' then
    if not exists(select from trust_ops.staff where user_id=uid) then raise exception 'Staff access required.' using errcode='42501'; end if;
    return jsonb_build_object('activation',jsonb_build_object(
      'business profiles',(select count(*) from public.businesses),
      'active service configured',(select count(distinct business_id) from public.services where active),
      'business policy published',(select count(distinct business_id) from booking_engine.stylist_policy_versions where service_id is null),
      'weekly schedule configured',(select count(distinct business_id) from public.availability_rules),
      'sandbox merchant linked',(select count(distinct business_id) from stripe_sandbox.merchant_accounts),
      'published profiles',(select count(*) from public.businesses where status='published'),
      'first accepted sandbox charge',(select count(*) from (
        select r.business_id from stripe_sandbox.payment_routes r
          join stripe_sandbox.charges c on c.booking_id=r.booking_id and c.disposition='accepted' where r.architecture='direct_v1'
        union
        select e.business_id from group_pay.charges c join group_pay.checkouts k on k.id=c.checkout_id
          join group_ops.events e on e.id=k.event_id join group_ops.quotes q on q.id=k.quote_id
          where q.merchant_account_id is not null and c.disposition='accepted'
      ) businesses_with_capture)),
      'queues',case when support or finance then jsonb_build_object(
        'notification retry due',(select count(*) from platform_ops.notification_outbox where status='failed' and provider_id is null and attempts<8 and next_attempt_at<=now()),
        'stalled notification claims',(select count(*) from platform_ops.notification_outbox where status='sending' and updated_at<=now()-interval '10 minutes'),
        'unprocessed Stripe events',(select count(*) from stripe_sandbox.inbox where processed_at is null),
        'Stripe events with failures',(select count(*) from stripe_sandbox.inbox where processed_at is null and last_error is not null),
        'Stripe jobs with failures',(select count(*) from stripe_sandbox.jobs where status='review' or last_error is not null),
        'finance executions failed',(select count(*) from platform_ops.finance_executions where status='failed')) end,
      'failed_jobs',case when support or finance then coalesce((
        select jsonb_agg(to_jsonb(job) order by job.activity_at desc) from (
          select o.id::text as reference,'email or SMS' as source,o.purpose as operation,o.status,o.attempts,
            o.updated_at as activity_at from platform_ops.notification_outbox o
          where o.status='failed' or (o.status='sending' and o.updated_at<=now()-interval '10 minutes')
          union all
          select j.id::text,'Stripe sandbox',j.operation,j.status,j.attempts,coalesce(j.started_at,j.created_at)
          from stripe_sandbox.jobs j where finance and (j.status='review' or j.last_error is not null)
          union all
          select i.id,'Stripe sandbox event',i.kind,'retry due',i.attempts,i.received_at
          from stripe_sandbox.inbox i where finance and i.processed_at is null and i.last_error is not null
          union all
          select f.id::text,'finance execution',f.subject_kind,f.status,f.attempts,f.updated_at
          from platform_ops.finance_executions f where finance and f.status='failed'
          order by activity_at desc limit 20
        ) job
      ),'[]'::jsonb) end,
      'alerts',case when support or finance then coalesce((
        select jsonb_agg(to_jsonb(a) order by a.created_at desc) from (
          select severity,code,message,created_at from platform_ops.operational_alerts where status='open' order by created_at desc limit 20
        ) a),'[]'::jsonb) end,
      'treasury',case when finance then platform_ops.sandbox_treasury_summary(platform_account)
        || jsonb_build_object('fixture_cash_remaining',platform_ops.reward_fixture_balance(),
          'fixture_pending_supplements',(select coalesce(sum(supplement_cents),0) from platform_ops.reward_redemptions where state in ('reserved','captured','review')),
          'fixture_settled_supplements',(select coalesce(sum(supplement_cents),0) from platform_ops.reward_redemptions where state='settled')) end);
  end if;

  if scope='dispute' then
    if not finance then raise exception 'Finance access required.' using errcode='42501'; end if;
    select jsonb_agg(to_jsonb(x) order by x.id) into output from (
      select d.id,d.charge_id,d.status,d.amount as cents,c.booking_id::text appointment,r.merchant_account_id as merchant,
        to_jsonb(d)->>'response_due_at' as response_due_at
      from stripe_sandbox.disputes d join stripe_sandbox.charges c on c.id=d.charge_id
      join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id where d.id=search or d.charge_id=search
      union all
      select d.id,d.charge_id,d.status,d.cents,k.event_id::text,q.merchant_account_id,to_jsonb(d)->>'response_due_at'
      from group_pay.disputes d join group_pay.charges c on c.id=d.charge_id join group_pay.checkouts k on k.id=c.checkout_id
      join group_ops.quotes q on q.id=k.quote_id where d.id=search or d.charge_id=search
    ) x;
  elsif scope in ('individual','group') then
    if not (support or finance) then raise exception 'Staff access required.' using errcode='42501'; end if;
    wanted:=search::uuid;
    if scope='individual' then
      select jsonb_build_object('id',r.id,'service',r.service_name,'studio',r.business_name,'status',r.status,
        'appointment',coalesce(q.starts_at,r.requested_start),'timezone',r.timezone,'quote',q.id,'service cents',q.total_cents,
        'payment merchant',case when finance then route.merchant_account_id end,
        'captured cents',case when finance then (select coalesce(sum(c.gross),0)
          from stripe_sandbox.charges c where c.booking_id=r.id and c.disposition='accepted') end,
        'refunded cents',case when finance then (select coalesce(sum(c.external_refunded),0)
          from stripe_sandbox.charges c where c.booking_id=r.id and c.disposition='accepted') end,
        'net platform fee cents',case when finance then (select coalesce(sum(f.cents-f.refunded_cents),0)
          from stripe_sandbox.application_fees f join stripe_sandbox.charges c on c.id=f.charge_id where c.booking_id=r.id) end,
        'cases',(select coalesce(jsonb_agg(c.id),'[]') from trust_ops.cases c where c.booking_id=r.id
          and (support or trust_ops.case_is_financial(c.kind))))
      into output from public.booking_requests r left join public.bookings b on b.id=r.id
      left join public.booking_quotes q on q.id=coalesce(b.active_quote_id,r.pending_quote_id)
      left join stripe_sandbox.payment_routes route on route.booking_id=r.id where r.id=wanted;
    else
      select jsonb_build_object('id',e.id,'event',e.title,'studio',b.name,'status',e.status,'timezone',e.timezone,
        'quote',q.id,'service cents',q.labor_cents+q.materials_cents,'payment state',p.state,'payment deadline',p.deadline,
        'payment merchant',case when finance then q.merchant_account_id end,
        'captured cents',case when finance then (select coalesce(sum(c.cents),0) from group_pay.checkouts k
          join group_pay.charges c on c.checkout_id=k.id where k.event_id=e.id and c.disposition='accepted') end,
        'refunded cents',case when finance then (select coalesce(sum(c.refunded_cents),0) from group_pay.checkouts k
          join group_pay.charges c on c.checkout_id=k.id where k.event_id=e.id and c.disposition='accepted') end,
        'net platform fee cents',case when finance then (select coalesce(sum(f.cents-f.refunded_cents),0) from group_pay.checkouts k
          join group_pay.charges c on c.checkout_id=k.id join group_pay.application_fees f on f.charge_id=c.id where k.event_id=e.id) end,
        'places',(select count(*) from group_ops.guests g where g.event_id=e.id and g.requested),
        'accepted places',(select count(*) from group_pay.quote_consents c where c.quote_id=e.accepted_quote),
        'finance reviews',case when finance then (select count(*) from platform_ops.finance_reviews f where f.event_id=e.id) end)
      into output from group_ops.events e join public.businesses b on b.id=e.business_id
      left join group_ops.quotes q on q.id=coalesce(e.accepted_quote,e.offered_quote)
      left join group_pay.plans p on p.quote_id=q.id where e.id=wanted;
    end if;
  else raise exception 'Unknown operations search.' using errcode='22023';
  end if;
  if output is not null then
    insert into trust_ops.audit(actor_id,action,subject) values(uid,'operations_'||scope,search);
  end if;
  return output;
end $$;
revoke execute on function trust_ops.case_operator(uuid,text),public.favored_hq_case_work(uuid,uuid,text,text),
  public.favored_hq_operations(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.favored_hq_case_work(uuid,uuid,text,text),public.favored_hq_operations(text,text,text) to authenticated;
