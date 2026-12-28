-- Give the sandbox worker a yes/no authorization check without exposing case evidence.
create function stripe_sandbox.direct_refund_authorized(wanted_job uuid, wanted_charge text)
returns boolean
language sql stable security definer set search_path=''
as $$
  select exists (
    select 1
    from trust_ops.cases review
    join stripe_sandbox.jobs j on j.id=review.refund_job
    join stripe_sandbox.charges c on c.booking_id=review.booking_id and c.id=wanted_charge
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where j.id=wanted_job and j.operation='refund'
      and j.input->>'charge'=c.id and j.input->>'case'=review.id::text
      and j.input->>'reason'='human_case_refund'
      and review.kind in ('refund','dispute') and review.status='refund_queued'
      and review.outcome='refund_approved'
      and c.disposition='accepted' and r.architecture='direct_v1'
  );
$$;

revoke execute on function stripe_sandbox.direct_refund_authorized(uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function stripe_sandbox.direct_refund_authorized(uuid,text) to beauty_sandbox_worker;
