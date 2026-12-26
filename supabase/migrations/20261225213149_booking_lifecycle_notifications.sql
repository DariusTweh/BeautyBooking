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
    when 'requested' then 'modification'
    when 'quoted' then 'modification'
    when 'completed' then 'modification'
    when 'declined' then 'cancellation'
    when 'no_show' then 'cancellation'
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
create function platform_ops.sandbox_payment_notify() returns trigger
language plpgsql security definer set search_path='' as $$
declare customer uuid; stylist uuid; details jsonb;
begin
  if new.disposition <> 'accepted' then return new; end if;
  select r.customer_id,b.owner_id into customer,stylist
    from public.booking_requests r join public.businesses b on b.id=r.business_id where r.id=new.booking_id;
  details := jsonb_build_object('booking_id',new.booking_id,'phase',new.phase);
  perform platform_ops.enqueue_notification(customer,'email','payment_status','sandbox-payment:'||new.id||':customer',details);
  perform platform_ops.enqueue_notification(stylist,'email','payment_status','sandbox-payment:'||new.id||':stylist',details);
  return new;
end $$;
revoke all on function platform_ops.sandbox_payment_notify() from public,anon,authenticated,service_role;

create trigger sandbox_payment_notify after insert on stripe_sandbox.charges
  for each row execute function platform_ops.sandbox_payment_notify();
