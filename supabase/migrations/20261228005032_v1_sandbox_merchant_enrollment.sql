-- Durable account creation attempts. Existing merchant associations remain immutable.
create table stripe_sandbox.merchant_enrollments (
  business_id uuid primary key references public.businesses(id),
  platform_id text not null check(platform_id ~ '^acct_[A-Za-z0-9]+$'),
  attempt_id uuid not null unique default gen_random_uuid(),
  started_at timestamptz not null default clock_timestamp(),
  account_id text unique,
  foreign key(business_id,account_id) references stripe_sandbox.merchant_accounts(business_id,account_id)
);
alter table stripe_sandbox.merchant_enrollments enable row level security;
revoke all on stripe_sandbox.merchant_enrollments from public, anon, authenticated, service_role;
grant select, insert(business_id,platform_id), update(account_id) on stripe_sandbox.merchant_enrollments to beauty_sandbox_worker;
grant insert(business_id,account_id) on stripe_sandbox.merchant_accounts to beauty_sandbox_worker;
create policy worker_merchant_enrollment on stripe_sandbox.merchant_enrollments for all to beauty_sandbox_worker
  using(true) with check(true);
