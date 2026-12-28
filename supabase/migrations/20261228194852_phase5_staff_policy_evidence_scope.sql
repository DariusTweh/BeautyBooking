create or replace function public.booking_policy_evidence(wanted uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with actor as (select booking_engine.actor() as id)
  select coalesce(jsonb_agg(jsonb_build_object(
      'quote',a.quote_id,'acceptedAt',a.accepted_at,'authority','customer','policy',a.policy,
      'startsAt',q.starts_at,'timezone',q.timezone,'serviceCents',q.labor_cents+q.materials_cents)
    order by a.accepted_at,a.quote_id),'[]'::jsonb)
  from booking_engine.policy_acceptances a
  join public.booking_quotes q on q.id=a.quote_id
  join public.booking_requests r on r.id=q.request_id
  join public.businesses b on b.id=r.business_id
  cross join actor
  where r.id=wanted and (r.customer_id=actor.id or b.owner_id=actor.id or exists (
    select from trust_ops.cases c where c.booking_id=r.id and (
      trust_ops.has_role(actor.id,'support') or
      (trust_ops.case_is_financial(c.kind) and trust_ops.has_role(actor.id,'finance'))
    )
  ));
$$;
