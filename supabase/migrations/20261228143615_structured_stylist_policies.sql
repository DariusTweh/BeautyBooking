create table booking_engine.stylist_policy_versions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses,
  service_id uuid references public.services,
  terms jsonb not null check(jsonb_typeof(terms)='object'),
  published_by uuid not null references auth.users,
  published_at timestamptz not null default clock_timestamp()
);
create index stylist_policy_scope on booking_engine.stylist_policy_versions(business_id,service_id,published_at desc,id);
alter table booking_engine.stylist_policy_versions enable row level security;
revoke all on booking_engine.stylist_policy_versions from public,anon,authenticated,service_role;

create function booking_engine.guard_policy_version() returns trigger
language plpgsql set search_path='' as $$
begin
  raise exception 'Published policy versions are immutable.' using errcode='55000';
end $$;
create trigger immutable_stylist_policy before update or delete on booking_engine.stylist_policy_versions
for each row execute function booking_engine.guard_policy_version();

create table booking_engine.stylist_policy_drafts (
  business_id uuid not null references public.businesses,
  service_id uuid references public.services,
  terms jsonb not null,
  revision integer not null default 1,
  unique nulls not distinct(business_id,service_id)
);
alter table booking_engine.stylist_policy_drafts enable row level security;
revoke all on booking_engine.stylist_policy_drafts from public,anon,authenticated,service_role;

create function booking_engine.validate_stylist_policy(terms jsonb) returns void
language plpgsql immutable set search_path='' as $$
declare field record; cap integer;
begin
  if jsonb_typeof(terms) is distinct from 'object' or octet_length(terms::text)>18000 then
    raise exception 'Invalid policy.' using errcode='22023'; end if;
  for field in select * from jsonb_each(terms) loop
    cap:=case field.key
      when 'deposit_cents' then 999999 when 'deposit_percent' then 100
      when 'cancellation_hours' then 168 when 'reschedule_hours' then 168 when 'reschedule_fee_cents' then 999999
      when 'late_minutes' then 120 when 'late_fee_cents' then 999999 when 'late_cancel_minutes' then 240
      when 'dropoff_hours' then 168 when 'minimum_hair_inches' then 80 when 'rebook_days' then 365 else null end;
    if cap is not null then
      if jsonb_typeof(field.value)<>'number' or field.value::text !~ '^[0-9]{1,6}$'
        or (field.value::text)::integer not between 1 and cap then raise exception 'Invalid policy amount or deadline.' using errcode='22023'; end if;
    elsif field.key in ('washed_hair','blow_dried','detangled','consultation','reference_photo','enabled') then
      if jsonb_typeof(field.value)<>'boolean' then raise exception 'Invalid policy option.' using errcode='22023'; end if;
    elsif field.key in ('refund_conditions','preparation','dropoff_instructions','materials','guests','reschedule_conditions',
      'stylist_cancellation','product_restrictions','exceptions') then
      if jsonb_typeof(field.value)<>'string' or length(field.value#>>'{}')>500 then raise exception 'Invalid policy instructions.' using errcode='22023'; end if;
    else raise exception 'Unknown policy field.' using errcode='22023';
    end if;
  end loop;
  if (terms ? 'deposit_cents' and terms ? 'deposit_percent')
    or (terms ? 'late_fee_cents' and not terms ? 'late_minutes')
    or (terms ? 'late_cancel_minutes' and coalesce((terms->>'late_minutes')::int,0)>=(terms->>'late_cancel_minutes')::int)
    or (terms ? 'dropoff_hours' and nullif(btrim(terms->>'dropoff_instructions'),'') is null) then
    raise exception 'Resolve conflicting deposits, grace periods or drop-off instructions.' using errcode='22023';
  end if;
end $$;

create function booking_engine.merge_stylist_terms(defaults jsonb, overrides jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select (case when overrides ? 'deposit_percent' then coalesce(defaults,'{}')-'deposit_cents'
    when overrides ? 'deposit_cents' then coalesce(defaults,'{}')-'deposit_percent'
    else coalesce(defaults,'{}') end)||coalesce(overrides,'{}');
$$;
revoke execute on function booking_engine.merge_stylist_terms(jsonb,jsonb) from public,anon,authenticated,service_role;

create function booking_engine.effective_stylist_policy(studio uuid, service uuid) returns jsonb
language sql stable set search_path='' as $$
  select case when fallback.id is null and specific.id is null then null else
    booking_engine.merge_stylist_terms(fallback.terms,specific.terms)||
    jsonb_strip_nulls(jsonb_build_object('business_policy_version',fallback.id,'service_policy_version',specific.id)) end
  from (select 1) root
  left join lateral (select id,terms from booking_engine.stylist_policy_versions
    where business_id=studio and service_id is null order by published_at desc,id desc limit 1) fallback on true
  left join lateral (select id,terms from booking_engine.stylist_policy_versions
    where business_id=studio and service_id=service order by published_at desc,id desc limit 1) specific on true;
$$;
revoke execute on function booking_engine.validate_stylist_policy(jsonb),booking_engine.effective_stylist_policy(uuid,uuid)
from public,anon,authenticated,service_role;

create function public.stylist_policy_workspace(service uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare studio uuid; draft booking_engine.stylist_policy_drafts; published booking_engine.stylist_policy_versions;
begin
  select id into studio from public.businesses where owner_id=booking_engine.actor() and status<>'suspended';
  if studio is null or (service is not null and not exists(select from public.services where id=service and business_id=studio)) then
    raise exception 'Policy workspace unavailable.' using errcode='42501'; end if;
  select * into draft from booking_engine.stylist_policy_drafts where business_id=studio and service_id is not distinct from service;
  select * into published from booking_engine.stylist_policy_versions where business_id=studio and service_id is not distinct from service
    order by published_at desc,id desc limit 1;
  return jsonb_build_object('draft',draft.terms,'revision',draft.revision,'published',published.terms,'version',published.id,
    'effective',case when draft.terms is not null then
      booking_engine.merge_stylist_terms(case when service is not null then booking_engine.effective_stylist_policy(studio,null) end,draft.terms)
      else booking_engine.effective_stylist_policy(studio,service) end);
end $$;

create function public.save_stylist_policy(service uuid, terms jsonb, expected integer, publish boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare studio uuid; actor uuid:=booking_engine.actor(); draft booking_engine.stylist_policy_drafts; result uuid; inherited jsonb; override_terms jsonb;
begin
  select id into studio from public.businesses where owner_id=actor and status<>'suspended' for update;
  if studio is null or (service is not null and not exists(select from public.services where id=service and business_id=studio)) then
    raise exception 'Policy workspace unavailable.' using errcode='42501'; end if;
  select * into draft from booking_engine.stylist_policy_drafts where business_id=studio and service_id is not distinct from service;
  if coalesce(draft.revision,0) is distinct from expected then raise exception 'This draft changed in another tab.' using errcode='40001'; end if;
  if publish then
    if draft.terms is null then raise exception 'Save the draft before publication.' using errcode='22023'; end if;
    terms:=draft.terms;
  end if;
  if service is not null then
    select p.terms into inherited from booking_engine.stylist_policy_versions p where p.business_id=studio and p.service_id is null
      order by p.published_at desc,p.id desc limit 1;
  end if;
  perform booking_engine.validate_stylist_policy(booking_engine.merge_stylist_terms(inherited,terms));
  if not publish then
    insert into booking_engine.stylist_policy_drafts(business_id,service_id,terms) values(studio,service,terms)
      on conflict(business_id,service_id) do update set terms=excluded.terms,revision=stylist_policy_drafts.revision+1;
    return null;
  end if;
  if service is null then
    for override_terms in select distinct on (p.service_id) p.terms from booking_engine.stylist_policy_versions p
      where p.business_id=studio and p.service_id is not null order by p.service_id,p.published_at desc,p.id desc
    loop
      perform booking_engine.validate_stylist_policy(booking_engine.merge_stylist_terms(terms,override_terms));
    end loop;
  end if;
  insert into booking_engine.stylist_policy_versions(business_id,service_id,terms,published_by)
    values(studio,service,terms,actor) returning id into result;
  delete from booking_engine.stylist_policy_drafts where business_id=studio and service_id is not distinct from service;
  return result;
end $$;

create function public.published_stylist_policy(profile_slug text, service uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select booking_engine.effective_stylist_policy(b.id,service) from public.businesses b
  where b.slug=profile_slug and b.status='published' and b.visibility in ('public','marketplace_opt_in')
    and (service is null or exists(select from public.services s where s.id=service and s.business_id=b.id and s.active));
$$;

revoke execute on function public.stylist_policy_workspace(uuid),public.save_stylist_policy(uuid,jsonb,integer,boolean),
 public.published_stylist_policy(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.stylist_policy_workspace(uuid),public.save_stylist_policy(uuid,jsonb,integer,boolean) to authenticated;
grant execute on function public.published_stylist_policy(text,uuid) to anon,authenticated;

create or replace function booking_engine.freeze_quote_guidance() returns trigger
language plpgsql security definer set search_path='' as $$
declare terms jsonb; structured jsonb;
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
    select booking_engine.effective_stylist_policy(r.business_id,r.service_id) into structured
      from public.booking_requests r where r.id=new.request_id;
    terms:=coalesce(terms,'{}')||coalesce(structured,'{}');
  end if;
  insert into booking_engine.quote_guidance(quote_id,policy) values(new.id,coalesce(terms,'{}'));
  return new;
end;
$$;

create table booking_engine.policy_acceptances (
  quote_id uuid primary key references public.booking_quotes,
  customer_id uuid not null references auth.users,
  service_id uuid references public.services,
  event_id uuid not null unique,
  accepted_at timestamptz not null default clock_timestamp(),
  policy jsonb not null
);
alter table booking_engine.policy_acceptances enable row level security;
revoke all on booking_engine.policy_acceptances from public,anon,authenticated,service_role;
create trigger immutable_policy_acceptance before update or delete on booking_engine.policy_acceptances
for each row execute function booking_engine.guard_policy_version();

create function booking_engine.record_policy_acceptance() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.kind not in ('accepted','rescheduled') or new.quote_id is null then return new; end if;
  insert into booking_engine.policy_acceptances(quote_id,customer_id,service_id,event_id,policy)
    select new.quote_id,r.customer_id,r.service_id,new.id,g.policy
    from public.booking_requests r join booking_engine.quote_guidance g on g.quote_id=new.quote_id
    where r.id=new.request_id and new.actor_id=r.customer_id and
      (g.policy ? 'business_policy_version' or g.policy ? 'service_policy_version')
    on conflict(quote_id) do nothing;
  return new;
end $$;
revoke execute on function booking_engine.record_policy_acceptance() from public,anon,authenticated,service_role;
create trigger record_policy_acceptance after insert on public.booking_events
for each row execute function booking_engine.record_policy_acceptance();

create function public.booking_policy_evidence(wanted uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('quote',a.quote_id,'acceptedAt',a.accepted_at,'policy',a.policy)
    order by a.accepted_at),'[]'::jsonb)
    from booking_engine.policy_acceptances a join public.booking_quotes q on q.id=a.quote_id
    join public.booking_requests r on r.id=q.request_id join public.businesses b on b.id=r.business_id
    where r.id=wanted and (r.customer_id=booking_engine.actor() or b.owner_id=booking_engine.actor()
      or trust_ops.has_role(booking_engine.actor(),'support') or trust_ops.has_role(booking_engine.actor(),'finance'));
$$;
revoke execute on function public.booking_policy_evidence(uuid) from public,anon,service_role;
grant execute on function public.booking_policy_evidence(uuid) to authenticated;
