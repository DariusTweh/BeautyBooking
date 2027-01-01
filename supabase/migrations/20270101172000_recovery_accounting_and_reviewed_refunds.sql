create or replace function public.favored_studio_recovery(studio_id uuid, enabled_now boolean default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  if not exists(select from public.businesses where id=studio_id and owner_id=actor and status<>'suspended') then
    raise exception 'Studio unavailable.' using errcode='42501';
  end if;
  if enabled_now is not null then
    insert into booking_engine.recovery_settings values(studio_id,enabled_now)
      on conflict(business_id) do update set enabled=excluded.enabled;
  end if;
  return jsonb_build_object(
    'enabled',coalesce((select enabled from booking_engine.recovery_settings where business_id=studio_id),false),
    'requests',(select coalesce(jsonb_agg(p),'[]') from (
      select change.id,r.id as booking,r.service_name,original.starts_at as original_start,change.requested_start
      from booking_engine.v1_reschedules change join public.booking_requests r on r.id=change.booking_id
      join public.bookings original on original.id=r.id and original.active_quote_id=change.original_quote
      where r.business_id=studio_id and r.status='confirmed' and change.state='pending'
        and original.starts_at>clock_timestamp() and change.requested_start>clock_timestamp()
      order by change.submitted_at limit 50
    ) p),
    'preferences',(select coalesce(jsonb_agg(p),'[]') from (
      select s.name as service,left(p.account_id::text,8) as customer_reference,p.date_from,p.date_to,p.minute_from,p.minute_to,p.notify,p.opted_in_at,
        (extract(epoch from (upper(fit.occupied)-lower(fit.occupied)))/60)::integer-s.buffer_minutes as duration
      from booking_engine.v1_recovery_preferences p join public.services s on s.id=p.service_id
      left join lateral (select booking_engine.waitlist_occupied(s,p.options,statement_timestamp()) as occupied) fit on true
      where s.business_id=studio_id order by p.opted_in_at limit 50
    ) p),
    'openings',(select coalesce(jsonb_agg(o),'[]') from (
      select opening.reservation_id,opening.booking_id,opening.replacement_booking,lower(opening.occupied) starts_at,opening.matched_count,
        s.name as service,
        (select count(*) from booking_engine.v1_recovery_offers n where n.opening_id=opening.reservation_id) notices,
        case when r.status in ('confirmed','in_progress','completed') then q.total_cents end as confirmed_value,
        case when r.status='completed' then q.total_cents end as completed_service_value,
        case when opening.replacement_booking is null and s.active
          and booking_engine.v1_service_available(studio_id,s.id,lower(opening.occupied))
          and booking_engine.is_bookable(studio_id,b.timezone,lower(opening.occupied))
          and booking_engine.open_ranges(studio_id,b.timezone,lower(opening.occupied),upper(opening.occupied)) @> opening.occupied
          and booking_engine.fits(studio_id,opening.occupied,null)
          then s.labor_cents+s.materials_cents end as potential_value,
        coalesce(voluntary.requested,0) as voluntary_requested,
        coalesce(voluntary.confirmed,0) as voluntary_confirmed,
        (select coalesce(sum(greatest(ch.gross-snap.protection,0)),0) from stripe_sandbox.charges ch
          join stripe_sandbox.checkouts ck on ck.id=ch.checkout_id join stripe_sandbox.snapshots snap on snap.id=ck.snapshot_id
          where ch.booking_id=r.id and ch.phase='deposit' and ch.disposition='accepted') as collected_deposit
      from booking_engine.released_openings opening join public.services s on opening.service_id=s.id
      join public.businesses b on b.id=opening.business_id
      left join public.booking_requests r on r.id=opening.replacement_booking
      left join public.booking_quotes q on q.id=opening.replacement_quote
      left join lateral (
        select sum(d.additional_principal)::integer requested,
          sum(d.additional_principal) filter(where trust_ops.case_state(c)='refunded')::integer confirmed
        from booking_engine.release_financial_decisions d join trust_ops.cases c on c.id=d.case_id
        where d.booking_id=opening.booking_id and d.kind='voluntary_recovery'
      ) voluntary on opening.replacement_booking is not null
      where opening.business_id=studio_id order by opening.released_at desc limit 50
    ) o)
  );
end $$;


-- A verified provider delivery can resolve a previous worker review when it
-- proves the same approved original-payer amount settled.
create function stripe_sandbox.reconcile_reviewed_refund_delivery() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update stripe_sandbox.jobs j set status='submitted',result_id=f.id,last_error=null
  from stripe_sandbox.refunds f join stripe_sandbox.v1_refund_obligations o on o.charge_id=f.charge_id
  cross join lateral stripe_sandbox.v1_refund_position(o.booking_id,o.charge_id) position
  where f.id=new.object_id and f.job_id=j.id and f.status='succeeded' and j.status='review'
    and j.operation='refund' and j.input->>'reason'='human_case_refund' and j.input ? 'v1_basis'
    and f.amount=(j.input->>'amount')::integer and position.state='reconciled'
    and stripe_sandbox.direct_refund_authorized(j.id,f.charge_id);
  return new;
end $$;
revoke all on function stripe_sandbox.reconcile_reviewed_refund_delivery() from public,anon,authenticated,service_role;
create trigger reconcile_reviewed_refund_delivery after update of processed_at on stripe_sandbox.inbox
for each row when (old.processed_at is null and new.processed_at is not null and new.kind in ('refund.created','refund.updated'))
execute function stripe_sandbox.reconcile_reviewed_refund_delivery();

create or replace function public.favored_v1_guardian_available(wanted_slug text, private_link boolean) returns boolean
language sql stable security definer set search_path='' as $$ select false; $$;
notify pgrst, 'reload schema';
