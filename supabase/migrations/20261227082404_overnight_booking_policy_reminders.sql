create table public.stylist_reminder_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  enabled boolean not null default false,
  preparation text not null default '' check(char_length(preparation)<=500),
  washed_hair boolean not null default false,
  dropoff_hours smallint check(dropoff_hours between 1 and 168),
  cancellation_hours smallint check(cancellation_hours between 1 and 168),
  late_minutes smallint check(late_minutes between 1 and 120),
  balance_reminder boolean not null default false
);
alter table public.stylist_reminder_settings enable row level security;
revoke all on public.stylist_reminder_settings from public,anon,authenticated,service_role;
grant select,insert,update on public.stylist_reminder_settings to authenticated;
create policy own_reminder_settings on public.stylist_reminder_settings to authenticated
  using (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=(select auth.uid()) and b.status<>'suspended'))
  with check (exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=(select auth.uid()) and b.status<>'suspended'));

create table booking_engine.quote_guidance (
  quote_id uuid primary key references public.booking_quotes(id) on delete cascade,
  policy jsonb not null check(jsonb_typeof(policy)='object')
);
alter table booking_engine.quote_guidance enable row level security;
revoke all on booking_engine.quote_guidance from public,anon,authenticated,service_role;

create function booking_engine.freeze_quote_guidance() returns trigger
language plpgsql security definer set search_path='' as $$
declare terms jsonb;
begin
  -- A change of appointment time keeps the accepted preparation and reminder terms.
  select g.policy into terms from public.bookings b
    join booking_engine.quote_guidance g on g.quote_id=b.active_quote_id where b.id=new.request_id;
  if terms is null then
    select jsonb_strip_nulls(jsonb_build_object(
      'enabled',coalesce(setting.enabled,false),
      'preparation',nullif(concat_ws(E'\n',nullif(setting.preparation,''),nullif(left(service.menu_details->>'preparation',350),'')),''),
      'washed_hair',coalesce(setting.washed_hair,false),
      'dropoff_hours',setting.dropoff_hours,
      'cancellation_hours',setting.cancellation_hours,
      'late_minutes',setting.late_minutes,
      'balance_reminder',coalesce(setting.balance_reminder,false)
    )) into terms from public.booking_requests r
    left join public.stylist_reminder_settings setting on setting.business_id=r.business_id
    left join public.services service on service.id=r.service_id and service.business_id=r.business_id
    where r.id=new.request_id;
  end if;
  insert into booking_engine.quote_guidance(quote_id,policy) values(new.id,coalesce(terms,'{}'));
  return new;
end;
$$;
create trigger freeze_quote_guidance after insert on public.booking_quotes
for each row execute function booking_engine.freeze_quote_guidance();

create function booking_engine.read_quote_guidance(wanted uuid)
returns table(quote_id uuid, policy jsonb) language sql stable security definer set search_path='' as $$
  select g.quote_id,g.policy from booking_engine.quote_guidance g
  join public.booking_quotes q on q.id=g.quote_id
  join public.booking_requests r on r.id=q.request_id
  join public.businesses b on b.id=r.business_id
  where r.id=wanted and ((select auth.uid())=r.customer_id or (select auth.uid())=b.owner_id);
$$;

create function public.read_quote_guidance(wanted uuid)
returns table(quote_id uuid, policy jsonb) language sql stable set search_path='' as $$
  select * from booking_engine.read_quote_guidance(wanted);
$$;

revoke execute on function booking_engine.freeze_quote_guidance(),booking_engine.read_quote_guidance(uuid),
  public.read_quote_guidance(uuid) from public,anon,authenticated,service_role;
grant execute on function booking_engine.read_quote_guidance(uuid),public.read_quote_guidance(uuid) to authenticated;

alter table platform_ops.notification_outbox drop constraint notification_outbox_purpose_check,
  add constraint notification_outbox_purpose_check check (purpose in
    ('confirmation','cancellation','reschedule','modification','payment_status','finance_review','appointment_reminder'));
alter table platform_ops.notification_outbox drop constraint notification_outbox_status_check,
  add constraint notification_outbox_status_check check (status in ('queued','sending','sent','failed','opted_out','cancelled'));
create index notification_reminder_booking_idx on platform_ops.notification_outbox((payload->>'booking_id'))
  where purpose='appointment_reminder';

create function platform_ops.enqueue_booking_reminder(
  recipient uuid, booking uuid, quote uuid, kind text, send_at timestamptz, body text
) returns void language plpgsql security definer set search_path='' as $$
declare notice uuid;
begin
  if send_at<clock_timestamp()-interval '1 second' then return; end if;
  notice:=platform_ops.enqueue_notification(recipient,'email','appointment_reminder',
    'appointment-reminder:'||booking||':'||quote||':'||kind,
    jsonb_build_object('booking_id',booking,'quote_id',quote,'reminder_kind',kind,'reminder_text',body));
  update platform_ops.notification_outbox set next_attempt_at=send_at where id=notice and status='queued';
end;
$$;

create function platform_ops.booking_balance_open(wanted uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from stripe_sandbox.charges c join stripe_sandbox.checkouts a on a.id=c.checkout_id
    join stripe_sandbox.snapshots s on s.id=a.snapshot_id
    where c.booking_id=wanted and c.phase='deposit' and c.disposition='accepted' and c.external_refunded=0
      and s.labor+s.materials-s.deposit >= 50
  ) and not exists(
    select 1 from stripe_sandbox.charges c where c.booking_id=wanted and c.phase='balance' and c.disposition='accepted'
  ) and not trust_ops.financial_hold(wanted);
$$;

create function platform_ops.revise_booking_reminders() returns trigger language plpgsql security definer set search_path='' as $$
declare item public.booking_requests; active public.booking_quotes; terms jsonb; cutoff timestamptz;
  prep text; appointment_label text; hours integer;
begin
  if new.kind not in ('accepted','rescheduled','cancelled','completed','no_show') then return new; end if;
  update platform_ops.notification_outbox set status='cancelled',updated_at=clock_timestamp()
    where purpose='appointment_reminder' and payload->>'booking_id'=new.request_id::text and status in ('queued','failed')
      and (case when new.kind in ('accepted','rescheduled') then (payload->>'quote_id') is distinct from new.quote_id::text
        when new.kind='completed' then payload->>'reminder_kind'<>'balance'
        else true end);
  if new.kind in ('cancelled','no_show') then return new; end if;
  select * into item from public.booking_requests where id=new.request_id;
  select q.* into active from public.bookings b join public.booking_quotes q on q.id=b.active_quote_id where b.id=new.request_id;
  select policy into terms from booking_engine.quote_guidance where quote_id=active.id;
  if coalesce((terms->>'enabled')::boolean,false)=false then return new; end if;
  if new.kind='completed' then
    if (terms->>'balance_reminder')::boolean and platform_ops.booking_balance_open(item.id) then
      perform platform_ops.enqueue_booking_reminder(item.customer_id,item.id,active.id,'balance',
        clock_timestamp()+interval '1 hour','Your appointment is complete. Review the remaining service balance in Favored.');
    end if;
    return new;
  end if;

  appointment_label:=to_char(active.starts_at at time zone active.timezone,'FMDay, FMMonth FMDD at HH12:MI AM')||' ('||active.timezone||')';
  prep:=concat_ws(E'\n',terms->>'preparation',
    case when (terms->>'washed_hair')::boolean then 'Please arrive with washed hair.' end);
  if prep<>'' then
    perform platform_ops.enqueue_booking_reminder(item.customer_id,item.id,active.id,'preparation',
      active.starts_at-interval '24 hours','Your appointment is '||appointment_label||'.'||E'\n'||prep);
  end if;
  hours:=(terms->>'dropoff_hours')::integer;
  if hours is not null then
    cutoff:=active.starts_at-make_interval(hours=>hours);
    perform platform_ops.enqueue_booking_reminder(item.customer_id,item.id,active.id,'dropoff',cutoff-interval '2 hours',
      'Hair drop-off is due '||to_char(cutoff at time zone active.timezone,'FMDay, FMMonth FMDD at HH12:MI AM')||' ('||active.timezone||').');
  end if;
  hours:=(terms->>'cancellation_hours')::integer;
  if hours is not null then
    cutoff:=active.starts_at-make_interval(hours=>hours);
    perform platform_ops.enqueue_booking_reminder(item.customer_id,item.id,active.id,'cancellation',cutoff-interval '2 hours',
      'Your agreed cancellation cutoff is '||to_char(cutoff at time zone active.timezone,'FMDay, FMMonth FMDD at HH12:MI AM')||' ('||active.timezone||'). Review your accepted terms in Favored.');
  end if;
  if terms ? 'late_minutes' then
    perform platform_ops.enqueue_booking_reminder(item.customer_id,item.id,active.id,'arrival',active.starts_at-interval '2 hours',
      'Your appointment is '||appointment_label||'. The late-arrival window is '||(terms->>'late_minutes')||' minutes. Contact your stylist if delayed.');
  end if;
  return new;
end;
$$;
create trigger revise_booking_reminders after insert on public.booking_events
for each row execute function platform_ops.revise_booking_reminders();

create function platform_ops.reminder_send_allowed(wanted uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare item platform_ops.notification_outbox; eligible boolean;
begin
  select * into item from platform_ops.notification_outbox where id=wanted for update;
  if item.status is distinct from 'sending' or item.purpose is distinct from 'appointment_reminder' then return false; end if;
  select exists(
    select 1 from public.booking_requests r join public.bookings b on b.id=r.id
    where r.id::text=item.payload->>'booking_id' and b.active_quote_id::text=item.payload->>'quote_id'
      and r.customer_id=item.recipient
      and (case when item.payload->>'reminder_kind'='balance' then r.status='completed' and platform_ops.booking_balance_open(r.id)
        else r.status='confirmed' and b.starts_at>clock_timestamp() end)
      and not exists(select 1 from platform_ops.notification_preferences p where p.user_id=item.recipient and not p.email_enabled)
  ) into eligible;
  if not eligible then
    update platform_ops.notification_outbox set status='cancelled',updated_at=clock_timestamp() where id=wanted;
  end if;
  return eligible;
end;
$$;
revoke execute on function platform_ops.enqueue_booking_reminder(uuid,uuid,uuid,text,timestamptz,text),
  platform_ops.booking_balance_open(uuid),platform_ops.revise_booking_reminders(),platform_ops.reminder_send_allowed(uuid)
  from public,anon,authenticated,service_role;
grant execute on function platform_ops.reminder_send_allowed(uuid) to beauty_notification_worker;
notify pgrst, 'reload schema';

-- Owner-only evidence reads expose references and delivery outcomes, never contacts or provider payloads.
create function booking_engine.read_booking_evidence(wanted uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare owner uuid; customer uuid;
begin
  select b.owner_id,r.customer_id into owner,customer from public.booking_requests r
    join public.businesses b on b.id=r.business_id where r.id=wanted;
  if owner is null or owner is distinct from (select auth.uid()) then return null; end if;
  return jsonb_build_object(
    'notifications',coalesce((
      select jsonb_agg(jsonb_build_object('kind',coalesce(o.payload->>'reminder_kind',o.purpose),
        'state',o.status,'quote',o.payload->>'quote_id','sent_at',o.sent_at,
        'delivery',coalesce((select jsonb_agg(jsonb_build_object('kind',e.event_type,'at',e.occurred_at) order by e.occurred_at)
          from platform_ops.notification_delivery_events e where e.outbox_id=o.id),'[]'))
        order by o.created_at)
      from platform_ops.notification_outbox o where o.payload->>'booking_id'=wanted::text and o.recipient=customer
    ),'[]'),
    'payments',coalesce((
      select jsonb_agg(jsonb_build_object('reference',c.id,'phase',c.phase,'gross',c.gross,
        'refund_cents',c.external_refunded,'status',c.disposition,'at',c.recorded_at,'fee_cents',
        case when c.phase='deposit' then s.protection else 0 end) order by c.recorded_at)
      from stripe_sandbox.charges c
      join stripe_sandbox.checkouts a on a.id=c.checkout_id
      join stripe_sandbox.snapshots s on s.id=a.snapshot_id
      where c.booking_id=wanted
    ),'[]')
  );
end;
$$;
create function public.read_booking_evidence(wanted uuid) returns jsonb
language sql stable set search_path='' as $$ select booking_engine.read_booking_evidence(wanted); $$;
revoke execute on function booking_engine.read_booking_evidence(uuid),public.read_booking_evidence(uuid)
  from public,anon,authenticated,service_role;
grant execute on function booking_engine.read_booking_evidence(uuid),public.read_booking_evidence(uuid) to authenticated;
notify pgrst, 'reload schema';

create function booking_engine.today_preparation(wanted_business uuid, local_day date)
returns table(booking_id uuid, service_name text, starts_at timestamptz, policy jsonb)
language sql stable security definer set search_path='' as $$
  select r.id,r.service_name,a.starts_at,g.policy
  from public.businesses b join public.booking_requests r on r.business_id=b.id
  join public.bookings a on a.id=r.id join booking_engine.quote_guidance g on g.quote_id=a.active_quote_id
  where b.id=wanted_business and b.owner_id=(select auth.uid()) and r.status in ('confirmed','in_progress')
    and a.starts_at>=local_day::timestamp at time zone b.timezone
    and a.starts_at<(local_day+1)::timestamp at time zone b.timezone
    and (g.policy ? 'preparation' or g.policy ? 'dropoff_hours' or g.policy->>'washed_hair'='true')
  order by a.starts_at,r.id;
$$;
create function public.today_preparation(wanted_business uuid, local_day date)
returns table(booking_id uuid, service_name text, starts_at timestamptz, policy jsonb)
language sql stable set search_path='' as $$
  select * from booking_engine.today_preparation(wanted_business,local_day);
$$;
revoke execute on function booking_engine.today_preparation(uuid,date),public.today_preparation(uuid,date)
  from public,anon,authenticated,service_role;
grant execute on function booking_engine.today_preparation(uuid,date),public.today_preparation(uuid,date) to authenticated;
notify pgrst, 'reload schema';
