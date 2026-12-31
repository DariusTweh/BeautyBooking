-- Operator-only acceptance harness. Deliberately outside deployed migrations.
-- Install only on the pinned hosted sandbox and revoke/drop after acceptance.
begin;
create schema if not exists sandbox_acceptance;
revoke all on schema sandbox_acceptance from public,anon,authenticated,service_role,beauty_sandbox_worker;
create table if not exists sandbox_acceptance.appointments (
  booking_id uuid primary key references public.booking_requests,
  customer_id uuid not null,
  professional_id uuid not null,
  designated_at timestamptz not null default clock_timestamp(),
  enabled_until timestamptz not null default clock_timestamp()+interval '2 hours',
  original_window tstzrange,
  synthetic_window tstzrange,
  exercised_at timestamptz
);
alter table sandbox_acceptance.appointments enable row level security;
revoke all on sandbox_acceptance.appointments from public,anon,authenticated,service_role,beauty_sandbox_worker;
create or replace function sandbox_acceptance.perform_service(wanted uuid) returns jsonb
language plpgsql set search_path='' as $$
declare a sandbox_acceptance.appointments; r public.booking_requests; b public.bookings; start_time timestamptz;
begin
  if session_user not in ('postgres','supabase_admin') then raise exception 'Operator access required.'; end if;
  select * into a from sandbox_acceptance.appointments where booking_id=wanted for update;
  select * into r from public.booking_requests where id=wanted for update;
  select * into b from public.bookings where id=wanted;
  if a.booking_id is null or a.enabled_until<=clock_timestamp() or a.customer_id<>r.customer_id
    or not exists(select from auth.users where id=a.customer_id and email='favored-financial-acceptance@example.invalid')
    or not exists(select from public.businesses where id=r.business_id and is_demo and owner_id=a.professional_id
      and id='70a941d1-d0ed-4975-9ada-1c7b7e642a66')
    or r.intake not like 'Controlled synthetic lifecycle acceptance:%'
    or r.created_at<a.designated_at-interval '10 minutes'
    or not exists(select from stripe_sandbox.payment_routes where booking_id=wanted and architecture='direct_v1'
      and merchant_account_id='acct_1UsRAIPVE00Wpbwl') then
    raise exception 'Not a designated synthetic sandbox appointment.';
  end if;
  if a.exercised_at is null then
    if r.status<>'confirmed' then raise exception 'A verified deposit must confirm the appointment first.'; end if;
    -- Only service schedule fields change. All audit and Stripe timestamps remain actual.
    start_time:=date_trunc('minute',clock_timestamp())-interval '2 days'
      -make_interval(mins=>(select count(*)::integer*30 from sandbox_acceptance.appointments where exercised_at is not null));
    update sandbox_acceptance.appointments set original_window=tstzrange(b.starts_at,b.ends_at,'[)'),
      synthetic_window=tstzrange(start_time,start_time+(b.ends_at-b.starts_at),'[)'),exercised_at=clock_timestamp() where booking_id=wanted;
    update public.booking_reservations set occupied=tstzrange(start_time,start_time+(b.ends_at-b.starts_at),'[)')
      where request_id=wanted and status='confirmed';
    update public.bookings set starts_at=start_time,ends_at=start_time+(b.ends_at-b.starts_at) where id=wanted;
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a.professional_id,'role','authenticated')::text,true);
  perform public.booking_transition(wanted,'start','Controlled synthetic elapsed service window',gen_random_uuid());
  perform public.booking_transition(wanted,'complete','Controlled synthetic service performance',gen_random_uuid());
  return (select to_jsonb(x) from booking_engine.v1_completion x where booking_id=wanted);
end $$;
revoke all on function sandbox_acceptance.perform_service(uuid) from public,anon,authenticated,service_role,beauty_sandbox_worker;
commit;
