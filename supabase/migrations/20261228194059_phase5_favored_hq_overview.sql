create function public.favored_hq_overview(days integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=trust_ops.actor(); since timestamptz; activity jsonb; finance jsonb;
begin
  if not exists(select from trust_ops.staff where user_id=uid) then
    raise exception 'Staff access is required.' using errcode='42501';
  end if;
  if days is null or days not in (30,90,365) then
    raise exception 'Choose a supported reporting period.' using errcode='22023';
  end if;
  since:=statement_timestamp()-make_interval(hours=>days*24);

  with booking_activity as (
    select b.id,b.business_id,b.customer_id,e.kind
    from public.booking_events e join public.booking_requests b on b.id=e.request_id
    where e.created_at>=since and e.kind in ('accepted','completed','cancelled')
  ), groups as (
    select id,business_id,organizer_id from group_ops.events where created_at>=since
  ), active_stylists as (
    select business_id from booking_activity where kind in ('accepted','completed')
    union select business_id from groups
  ), active_customers as (
    select customer_id from booking_activity where kind in ('accepted','completed')
    union select organizer_id from groups
  )
  select jsonb_build_object(
    'registered_stylists',(select count(*) from public.businesses),
    'verified_stylists',(select count(*) from trust_ops.verifications where kind='identity' and status='verified'
      and (expires_at is null or expires_at>=current_date)),
    'published_profiles',(select count(*) from public.businesses where status='published'),
    'active_stylists',(select count(*) from active_stylists),
    'registered_customers',(select count(*) from auth.users u where u.email_confirmed_at is not null and not u.is_anonymous
      and not exists(select from trust_ops.staff s where s.user_id=u.id)),
    'active_customers',(select count(*) from active_customers),
    'confirmed_appointments',(select count(distinct id) from booking_activity where kind='accepted'),
    'completed_appointments',(select count(distinct id) from booking_activity where kind='completed'),
    'cancelled_appointments',(select count(distinct id) from booking_activity where kind='cancelled'),
    'group_bookings',(select count(*) from groups),
    'open_cases',(select count(*) from trust_ops.cases where status<>'resolved'
      and (trust_ops.has_role(uid,'support') or (trust_ops.has_role(uid,'finance') and trust_ops.case_is_financial(kind)))),
    'notification_failures',(select count(*) from platform_ops.notification_outbox
      where updated_at>=since and status='failed' and (provider_id is not null or attempts>=8))
  ) into activity;

  if trust_ops.has_role(uid,'finance') then
    with service_volume as (
      select c.gross-case when c.phase='deposit' then s.protection else 0 end as cents
      from stripe_sandbox.charges c
      join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id and r.architecture='direct_v1'
      join stripe_sandbox.checkouts k on k.id=c.checkout_id
      join stripe_sandbox.snapshots s on s.id=k.snapshot_id
      where c.recorded_at>=since and c.disposition='accepted'
      union all
      select a.cents from group_pay.allocations a join group_pay.charges c on c.id=a.charge_id
      join group_pay.checkouts k on k.id=c.checkout_id
      join group_ops.quotes q on q.id=k.quote_id and q.merchant_account_id is not null
      where c.recorded_at>=since and c.disposition='accepted' and a.phase in ('deposit','balance')
    ), fee_revenue as (
      select f.cents,f.refunded_cents from stripe_sandbox.application_fees f
        join stripe_sandbox.charges c on c.id=f.charge_id where c.recorded_at>=since
      union all
      select f.cents,f.refunded_cents from group_pay.application_fees f
        join group_pay.charges c on c.id=f.charge_id where c.recorded_at>=since
    )
    select jsonb_build_object(
      'service_volume',(select coalesce(sum(cents),0) from service_volume),
      'platform_fee_gross',(select coalesce(sum(cents),0) from fee_revenue),
      'platform_fee_refund_adjusted',(select coalesce(sum(cents-refunded_cents),0) from fee_revenue),
      'reward_obligations',(select coalesce(sum(cents),0) from platform_ops.welcome_rewards where state in ('earned','reserved'))
    ) into finance;
  end if;
  return jsonb_build_object('activity',activity,'sandbox_finance',finance);
end $$;
revoke execute on function public.favored_hq_overview(integer) from public,anon,authenticated,service_role;
grant execute on function public.favored_hq_overview(integer) to authenticated;

-- Use a distinct queue alias to avoid shadowing the case-detail record.
create or replace function trust_ops.read(scope text, target text) returns jsonb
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
      'restrictedCases',coalesce((select jsonb_agg(jsonb_build_object('id',entry.id,'kind',entry.kind,'booking',entry.booking_id,
        'status',trust_ops.case_state(entry))) from trust_ops.cases entry where entry.business_id=wanted
        and trust_ops.case_is_financial(entry.kind) and entry.status<>'resolved' and trust_ops.case_state(entry)<>'refunded'),'[]'::jsonb),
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
        select entry.id,entry.kind,trust_ops.case_state(entry) as status,entry.created_at,b.name as business_name
        from trust_ops.cases entry join public.businesses b on b.id=entry.business_id
        where trust_ops.has_role(uid,'support') or (trust_ops.case_is_financial(entry.kind) and trust_ops.has_role(uid,'finance'))
        order by (trust_ops.case_state(entry) in ('resolved','refunded')),entry.created_at desc limit 75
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
