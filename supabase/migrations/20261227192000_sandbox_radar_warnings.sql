create table stripe_sandbox.radar_warnings (
  id text primary key,
  owner_account_id text not null,
  charge_id text not null references stripe_sandbox.charges(id),
  fraud_type text not null,
  actionable boolean not null,
  occurred_at timestamptz not null
);

create index stripe_radar_warnings_charge on stripe_sandbox.radar_warnings(charge_id);
alter table stripe_sandbox.radar_warnings enable row level security;
revoke all on stripe_sandbox.radar_warnings from public, anon, authenticated, service_role;
grant select, insert on stripe_sandbox.radar_warnings to beauty_sandbox_worker;
grant update (actionable) on stripe_sandbox.radar_warnings to beauty_sandbox_worker;

create policy worker_radar_warnings on stripe_sandbox.radar_warnings
  for all to beauty_sandbox_worker using (true) with check (true);
