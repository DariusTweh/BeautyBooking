-- Pass C1 journals are local simulation data. PostgREST and app roles have no access.
create schema finance_sim;
revoke all on schema finance_sim from public, anon, authenticated, service_role;

create table finance_sim.simulations (
  id uuid primary key,
  mode text not null default 'simulation' check (mode = 'simulation'),
  format_version integer not null default 1 check (format_version = 1),
  currency text not null default 'USD' check (currency = 'USD')
);

create table finance_sim.deliveries (
  simulation_id uuid not null references finance_sim.simulations,
  position integer not null check (position > 0),
  event_id text not null check (event_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$'),
  payload jsonb not null,
  primary key (simulation_id, position),
  unique (simulation_id, event_id),
  check (jsonb_typeof(payload) = 'object' and (payload ->> 'id') is not distinct from event_id)
);

create function finance_sim.is_balanced(legs jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(legs) <> 'array' then false else (
    select count(*) >= 2 and coalesce(bool_and(case
      when jsonb_typeof(item->'cents') = 'number' and (item->>'cents') ~ '^-?[1-9][0-9]{0,15}$'
      then abs((item->>'cents')::numeric) <= 9007199254740991
        and coalesce((item->>'account') ~ '^[a-z_]{1,60}$', false)
        and coalesce((item->>'scope') ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$', false)
      else false end), false)
      and sum(case when jsonb_typeof(item->'cents') = 'number' then (item->>'cents')::numeric else 0 end) = 0
    from jsonb_array_elements(legs) as rows(item)
  ) end;
$$;

create table finance_sim.journal (
  simulation_id uuid not null,
  event_id text not null,
  ordinal integer not null check (ordinal > 0),
  posted_at timestamptz not null check (isfinite(posted_at)),
  kind text not null check (kind ~ '^[a-z_]{1,60}$'),
  reference text not null check (reference ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$'),
  legs jsonb not null check (finance_sim.is_balanced(legs)),
  primary key (simulation_id, event_id, ordinal),
  foreign key (simulation_id, event_id) references finance_sim.deliveries (simulation_id, event_id)
);

create function finance_sim.immutable_history() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Simulation history is append-only.' using errcode = '55000';
end;
$$;

create trigger simulation_header_immutable before update or delete on finance_sim.simulations
  for each row execute function finance_sim.immutable_history();
create trigger simulation_deliveries_immutable before update or delete on finance_sim.deliveries
  for each row execute function finance_sim.immutable_history();
create trigger simulation_journal_immutable before update or delete on finance_sim.journal
  for each row execute function finance_sim.immutable_history();

alter table finance_sim.simulations enable row level security;
alter table finance_sim.deliveries enable row level security;
alter table finance_sim.journal enable row level security;
revoke all on all tables in schema finance_sim from public, anon, authenticated, service_role;
revoke execute on all functions in schema finance_sim from public, anon, authenticated, service_role;
