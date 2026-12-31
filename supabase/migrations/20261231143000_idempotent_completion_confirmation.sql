
create or replace function public.favored_v1_completion(wanted uuid, command text, method text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); result jsonb; x booking_engine.v1_completion; invoice jsonb;
begin
  if trust_ops.participant(wanted,actor) is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  if command='external-balance' and booking_engine.individual_invoice(wanted) is not null then
    raise exception 'Record external payments on the appointment invoice.' using errcode='22023';
  end if;
  select * into x from booking_engine.v1_completion where booking_id=wanted;
  if command='confirm' and x.customer_confirmed_at is not null
    and exists(select from public.booking_requests where id=wanted and customer_id=actor) then
    return jsonb_build_object('saved',true);
  end if;
  result:=public.favored_v1_completion_before_invoice(wanted,command,method);
  select * into x from booking_engine.v1_completion where booking_id=wanted;
  if command='read' and x.booking_id is not null then
    invoice:=booking_engine.individual_invoice(wanted);
    return result||jsonb_build_object(
      'service_performed_at',x.service_performed_at,
      'completion_summary_sent_at',x.completion_summary_sent_at,
      'finalized_by',x.finalized_by,
      'state',case when x.disputed_at is not null then 'completion_disputed'
        when x.finalized_at is not null and exists(select from platform_ops.welcome_reward_progress p where p.booking_id=wanted and p.qualifies)
          then 'loyalty_qualified'
        when x.finalized_at is not null then 'completion_finalized'
        when x.service_performed_at is not null and booking_engine.v1_paid_state(wanted)='outstanding' then 'service_performed'
        when x.service_performed_at is not null then 'customer_confirmation_pending'
        else 'appointment_confirmed' end,
      'financially_settled',booking_engine.v1_paid_state(wanted) in ('cash','external','provider_verified'),
      'outstanding',case when invoice is null then null else (invoice->>'outstanding')::integer end);
  end if;
  return result;
end $$;
