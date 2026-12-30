-- Serialize binding an individual cancellation refund to its provider
-- reference. Replays with the same reference remain safe.
create function stripe_sandbox.guard_v1_refund_reference() returns trigger
language plpgsql security definer set search_path='' as $$
declare expected stripe_sandbox.jobs;
begin
  if new.job_id is null then return new; end if;
  select * into expected from stripe_sandbox.jobs j where j.id=new.job_id and j.input ? 'v1_basis' for update;
  if not found then return new; end if;
  if expected.operation<>'refund' or expected.input->>'charge' is distinct from new.charge_id
    or (expected.input->>'amount')::integer is distinct from new.amount
    or exists(select from stripe_sandbox.refunds f where f.job_id=new.job_id and f.id<>new.id) then
    raise exception 'Provider refund reference differs from the approved cancellation refund.' using errcode='22023';
  end if;
  return new;
end $$;
revoke all on function stripe_sandbox.guard_v1_refund_reference() from public,anon,authenticated,service_role;
create trigger favored_v1_refund_reference_guard before insert or update of job_id,charge_id,amount on stripe_sandbox.refunds
  for each row execute function stripe_sandbox.guard_v1_refund_reference();
