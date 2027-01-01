-- Older workers can attempt to enqueue the residual balance of a cancelled
-- direct charge. Only its reviewed original-payer obligation can authorize it.
create function stripe_sandbox.skip_legacy_direct_cancellation_refund() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.operation='refund' and new.input->>'reason'='sandbox_booking_cancelled' and exists (
    select from stripe_sandbox.charges c join stripe_sandbox.payment_routes route on route.booking_id=c.booking_id
    where c.id=new.input->>'charge' and route.architecture='direct_v1'
  ) then return null; end if;
  return new;
end $$;
create trigger skip_legacy_direct_cancellation_refund before insert on stripe_sandbox.jobs
for each row execute function stripe_sandbox.skip_legacy_direct_cancellation_refund();
revoke all on function stripe_sandbox.skip_legacy_direct_cancellation_refund() from public,anon,authenticated,service_role;

-- Preserve the full original job and the provider reconciliation reference
-- when an operator removes a reviewed, unexecuted legacy job from the queue.
create table stripe_sandbox.retired_cancellation_refund_jobs (
  job_id uuid primary key,
  job jsonb not null,
  evidence text not null,
  retired_at timestamptz not null default clock_timestamp()
);
alter table stripe_sandbox.retired_cancellation_refund_jobs enable row level security;
revoke all on stripe_sandbox.retired_cancellation_refund_jobs from public,anon,authenticated,service_role;
