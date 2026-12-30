create table booking_engine.v1_guardian_intakes (
  booking_id uuid primary key references public.booking_requests,
  guardian_id uuid not null,
  appointment_name text not null check (length(appointment_name) between 1 and 60),
  age_band text not null check (age_band in ('under-6','6-12','13-17')),
  attested_at timestamptz not null default clock_timestamp()
);
alter table booking_engine.v1_guardian_intakes enable row level security;
revoke all on booking_engine.v1_guardian_intakes from public,anon,authenticated,service_role;

create function public.favored_v1_guardian_request(request_key uuid, wanted_slug text, wanted_service uuid,
  starts timestamptz, intake_notes text, private_link boolean, add_ons uuid[], appointment_name text,
  age_band text, guardian_attested boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); studio uuid; result uuid; prior booking_engine.v1_guardian_intakes;
begin
  perform booking_engine.v1_require_adult(actor);
  appointment_name:=btrim(appointment_name);
  if guardian_attested is distinct from true or coalesce(length(appointment_name),0) not between 1 and 60
    or appointment_name ~ '[[:cntrl:]]' or age_band is null or age_band not in ('under-6','6-12','13-17') then
    raise exception 'Guardian authority and appointment details are required.' using errcode='22023';
  end if;
  select id into studio from public.businesses where slug=wanted_slug for update;
  if studio is null or not booking_engine.v1_pilot(studio) then
    raise exception 'Guardian requests are available for participating professionals.' using errcode='42501';
  end if;
  if exists(select from public.booking_requests where id=request_key) then
    select g.* into prior from booking_engine.v1_guardian_intakes g
      join public.booking_requests r on r.id=g.booking_id
      where g.booking_id=request_key and g.guardian_id=actor and r.business_id=studio and r.service_id=wanted_service;
    if prior.booking_id is not null and prior.appointment_name=appointment_name and prior.age_band=age_band then
      return prior.booking_id;
    end if;
    raise exception 'Start a new request to book for a different person.' using errcode='22023';
  end if;
  result:=public.booking_request_create_priced(request_key,wanted_slug,wanted_service,starts,intake_notes,private_link,add_ons);
  insert into booking_engine.v1_guardian_intakes(booking_id,guardian_id,appointment_name,age_band)
    values(result,actor,appointment_name,age_band);
  return result;
end $$;

create function public.favored_v1_guardian_intake(wanted uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('name',i.appointment_name,'age_band',i.age_band)
  from booking_engine.v1_guardian_intakes i join public.booking_requests r on r.id=i.booking_id
  join public.businesses b on b.id=r.business_id
  where i.booking_id=wanted and auth.uid() in (i.guardian_id,b.owner_id)
$$;
revoke all on function public.favored_v1_guardian_request(uuid,text,uuid,timestamptz,text,boolean,uuid[],text,text,boolean),
  public.favored_v1_guardian_intake(uuid) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_guardian_request(uuid,text,uuid,timestamptz,text,boolean,uuid[],text,text,boolean),
  public.favored_v1_guardian_intake(uuid) to authenticated;

create function booking_engine.v1_restore_reliability(who uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare restricted_since timestamptz; cutoff timestamptz;
begin
  select since into restricted_since from booking_engine.v1_request_only where account_id=who for update;
  if restricted_since is null then return true; end if;
  if restricted_since+interval '30 days'>clock_timestamp() or exists (
    select from booking_engine.v1_no_shows n where n.customer_id=who and n.state='disputed'
  ) then return false; end if;

  select greatest(restricted_since,max(n.decided_at)) into cutoff
    from booking_engine.v1_no_shows n where n.customer_id=who and n.state='confirmed';
  if 3>(select count(*) from (
    select r.id from public.booking_requests r join booking_engine.v1_completion c on c.booking_id=r.id
    where r.customer_id=who and r.status='completed' and c.reported_at>cutoff
      and c.finalized_at is not null and c.disputed_at is null and not trust_ops.financial_hold(r.id)
    limit 3
  ) eligible) then return false; end if;

  delete from booking_engine.v1_request_only where account_id=who;
  insert into trust_ops.audit(actor_id,action,subject) values(who,'v1.reliability.restored',who::text);
  return true;
end $$;
revoke all on function booking_engine.v1_restore_reliability(uuid) from public,anon,authenticated,service_role;

create or replace function booking_engine.v1_request_restrictions() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from booking_engine.v1_customer_blocks b where b.business_id=new.business_id and b.customer_id=new.customer_id) then
    raise exception 'This professional cannot take new bookings from this account.' using errcode='42501';
  end if;
  if new.instant_checkout and not booking_engine.v1_restore_reliability(new.customer_id) then
    raise exception 'Your account can request appointments for professional approval.' using errcode='42501';
  end if;
  return new;
end $$;

create function public.favored_v1_guardian_available(wanted_slug text, private_link boolean) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(booking_engine.v1_pilot((booking_engine.booking_business(wanted_slug,private_link)).id),false)
$$;
revoke all on function public.favored_v1_guardian_available(text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.favored_v1_guardian_available(text,boolean) to authenticated;
