create or replace function platform_ops.revise_booking_reminders() returns trigger language plpgsql security definer set search_path='' as $$
declare item public.booking_requests; active public.booking_quotes; terms jsonb; cutoff timestamptz;
  prep text; appointment_label text; hours integer;
begin
  if new.kind not in ('accepted','rescheduled','cancelled','completed','no_show') then return new; end if;
  update platform_ops.notification_outbox set status='cancelled',updated_at=clock_timestamp()
    where purpose='appointment_reminder' and payload->>'booking_id'=new.request_id::text and status in ('queued','failed')
      and (case when new.kind in ('accepted','rescheduled') then (payload->>'quote_id') is distinct from new.quote_id::text or payload->>'reminder_kind'='deposit'
        when new.kind='completed' then payload->>'reminder_kind' not in ('balance','review','rebooking','rewards')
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
    case when (terms->>'washed_hair')::boolean then 'Please arrive with washed hair.' end,
    case when (terms->>'blow_dried')::boolean then 'Please arrive with blow-dried hair.' end,
    case when (terms->>'detangled')::boolean then 'Please arrive with detangled hair.' end,
    nullif(terms->>'materials',''),nullif(terms->>'product_restrictions',''));
  if prep<>'' then
    perform platform_ops.enqueue_booking_reminder(item.customer_id,item.id,active.id,'preparation',
      active.starts_at-interval '24 hours','Your appointment is '||appointment_label||'.'||E'\n'||prep);
  end if;
  hours:=(terms->>'dropoff_hours')::integer;
  if hours is not null then
    cutoff:=active.starts_at-make_interval(hours=>hours);
    perform platform_ops.enqueue_booking_reminder(item.customer_id,item.id,active.id,'dropoff',cutoff-interval '2 hours',
      'Hair drop-off is due '||to_char(cutoff at time zone active.timezone,'FMDay, FMMonth FMDD at HH12:MI AM')||' ('||active.timezone||').'||coalesce(E'\n'||(terms->>'dropoff_instructions'),''));
  end if;
  hours:=(terms->>'cancellation_hours')::integer;
  if hours is not null then
    cutoff:=active.starts_at-make_interval(hours=>hours);
    perform platform_ops.enqueue_booking_reminder(item.customer_id,item.id,active.id,'cancellation',cutoff-interval '24 hours',
      'Your agreed cancellation cutoff is '||to_char(cutoff at time zone active.timezone,'FMDay, FMMonth FMDD at HH12:MI AM')||' ('||active.timezone||'). Review your accepted terms in Favored.');
  end if;
  hours:=(terms->>'reschedule_hours')::integer;
  if hours is not null then
    cutoff:=active.starts_at-make_interval(hours=>hours);
    perform platform_ops.enqueue_booking_reminder(item.customer_id,item.id,active.id,'rescheduling',cutoff-interval '24 hours',
      'Your rescheduling cutoff is '||to_char(cutoff at time zone active.timezone,'FMDay, FMMonth FMDD at HH12:MI AM')||' ('||active.timezone||').');
  end if;
  if terms ? 'late_minutes' then
    perform platform_ops.enqueue_booking_reminder(item.customer_id,item.id,active.id,'arrival',active.starts_at-interval '2 hours',
      'Your appointment is '||appointment_label||'. The late-arrival window is '||(terms->>'late_minutes')||' minutes. Contact your stylist if delayed.');
  end if;
  return new;
end;
$$;

create table group_ops.policy_snapshots (
  quote_id uuid not null,
  guest_id uuid not null,
  policy jsonb not null,
  primary key(quote_id,guest_id),
  foreign key(quote_id,guest_id) references group_ops.quote_items(quote_id,guest_id)
);
alter table group_ops.policy_snapshots enable row level security;
revoke all on group_ops.policy_snapshots from public,anon,authenticated,service_role;
create trigger immutable_group_policy before update or delete on group_ops.policy_snapshots
for each row execute function booking_engine.guard_policy_version();

create function group_ops.snapshot_place_policy() returns trigger
language plpgsql security definer set search_path='' as $$
declare terms jsonb;
begin
  select original.policy into terms from group_ops.events e
    join group_ops.policy_snapshots original on original.quote_id=e.accepted_quote and original.guest_id=new.guest_id
    where e.id=new.event_id;
  if terms is null then
    select booking_engine.effective_stylist_policy(e.business_id,g.service_id) into terms
      from group_ops.events e join group_ops.guests g on g.event_id=e.id where e.id=new.event_id and g.id=new.guest_id;
  end if;
  if terms is not null then insert into group_ops.policy_snapshots values(new.quote_id,new.guest_id,terms); end if;
  return new;
end $$;
create trigger snapshot_place_policy after insert on group_ops.quote_items
for each row execute function group_ops.snapshot_place_policy();

create function public.group_policy_evidence(wanted uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('guest',g.id,'name',g.name,'policy',p.policy,'starts',i.starts_at,
    'quote',q.id,'acceptedAt',consent.accepted_at) order by i.position),'[]'::jsonb)
  from group_ops.events e join public.businesses b on b.id=e.business_id
  join group_ops.quotes q on q.id=coalesce(e.accepted_quote,e.offered_quote)
  join group_ops.policy_snapshots p on p.quote_id=q.id
  join group_ops.quote_items i on i.quote_id=q.id and i.guest_id=p.guest_id
  join group_ops.guests g on g.id=p.guest_id
  left join group_pay.quote_consents consent on consent.quote_id=q.id and consent.guest_id=g.id
  where e.id=wanted and (b.owner_id=booking_engine.actor() or g.guest_user=booking_engine.actor()
    or (g.guest_user is null and exists(select from group_pay.representatives r
      where r.event_id=e.id and r.guest_id=g.id and r.actor_id=booking_engine.actor())));
$$;
revoke execute on function group_ops.snapshot_place_policy(),public.group_policy_evidence(uuid) from public,anon,authenticated,service_role;
grant execute on function public.group_policy_evidence(uuid) to authenticated;

create function stripe_sandbox.instant_policy_versions(wanted uuid, customer uuid) returns text
language sql stable security definer set search_path='' as $$
  select coalesce(g.policy->>'business_policy_version','')||'/'||coalesce(g.policy->>'service_policy_version','')
  from booking_engine.quote_guidance g join public.booking_quotes q on q.id=g.quote_id
  join public.booking_requests r on r.id=q.request_id
  where g.quote_id=wanted and r.customer_id=customer and r.instant_checkout;
$$;
revoke execute on function stripe_sandbox.instant_policy_versions(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function stripe_sandbox.instant_policy_versions(uuid,uuid) to beauty_sandbox_worker;

-- Eligibility requiring a stylist review continues through the request flow.
create or replace function stripe_sandbox.instant_terms(profile_slug text, service_ref uuid, merchant text)
returns text language sql stable security definer set search_path='' as $$
  select policy.cancellation_terms from public.businesses b
  join public.booking_settings policy on policy.business_id=b.id
  join public.services s on s.business_id=b.id
  join stripe_sandbox.merchant_accounts m on m.business_id=b.id and m.account_id=merchant
  cross join lateral (select booking_engine.effective_stylist_policy(b.id,s.id) as requirements) published
  where b.slug=profile_slug and b.status='published' and b.visibility in ('public','marketplace_opt_in')
    and s.id=service_ref and s.active and s.booking_mode='instant'
    and published.requirements->'consultation' is distinct from 'true'::jsonb
    and published.requirements->'reference_photo' is distinct from 'true'::jsonb
    and not coalesce(published.requirements ? 'minimum_hair_inches',false)
    and s.labor_cents+s.materials_cents>0
    and nullif(btrim(s.menu_details->>'bookingRestrictions'),'') is null
    and (s.menu_details->>'addOnMode' is distinct from 'quote' or nullif(btrim(s.menu_details->>'addOn'),'') is null);
$$;

-- Reuse the appointment evidence for staff with an authorized case.
create or replace function booking_engine.read_booking_evidence(wanted uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare owner uuid; customer uuid; appointment_timezone text;
begin
  select b.owner_id,r.customer_id,r.timezone into owner,customer,appointment_timezone from public.booking_requests r
    join public.businesses b on b.id=r.business_id where r.id=wanted;
  if owner is null then return null; end if;
  if owner is distinct from (select auth.uid()) and not exists (
    select from trust_ops.cases c where c.booking_id=wanted and (
      trust_ops.has_role((select auth.uid()),'support') or
      (trust_ops.case_is_financial(c.kind) and trust_ops.has_role((select auth.uid()),'finance'))
    )
  ) then return null; end if;
  return jsonb_build_object(
    'timezone',appointment_timezone,
    'schedule',coalesce((select jsonb_agg(jsonb_build_object('kind',e.kind,'at',e.created_at,'actor',case when e.actor_id=customer then 'customer' when e.actor_id=owner then 'stylist' else 'system' end)
      order by e.created_at,e.id) from public.booking_events e where e.request_id=wanted),'[]'),
    'notifications',coalesce((
      select jsonb_agg(jsonb_build_object('kind',coalesce(o.payload->>'reminder_kind',o.purpose),
        'state',o.status,'next_attempt_at',o.next_attempt_at,'created_at',o.created_at,'quote',o.payload->>'quote_id','sent_at',o.sent_at,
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
