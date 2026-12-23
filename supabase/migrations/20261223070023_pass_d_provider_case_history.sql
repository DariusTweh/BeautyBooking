create table trust_ops.provider_history (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.booking_requests,
  provider_ref text not null,
  kind text not null check (kind in ('refund','chargeback')),
  status text not null,
  cents integer not null check (cents>0),
  at timestamptz not null default clock_timestamp()
);
create index trust_provider_history_booking on trust_ops.provider_history(booking_id,at);
alter table trust_ops.provider_history enable row level security;
revoke all on trust_ops.provider_history from public,anon,authenticated,service_role;

insert into trust_ops.provider_history(booking_id,provider_ref,kind,status,cents,at)
select c.booking_id,f.id,'refund',f.status,f.amount,f.recorded_at from stripe_sandbox.refunds f
join stripe_sandbox.charges c on c.id=f.charge_id
union all
select c.booking_id,d.id,'chargeback',d.status,d.amount,d.recorded_at from stripe_sandbox.disputes d
join stripe_sandbox.charges c on c.id=d.charge_id;

create function trust_ops.provider_transition() returns trigger
language plpgsql security definer set search_path='' as $$
declare booking uuid; change_id uuid; support_case trust_ops.cases;
begin
  if tg_op='UPDATE' and old.status=new.status then return new; end if;
  select booking_id into booking from stripe_sandbox.charges where id=new.charge_id;
  insert into trust_ops.provider_history(booking_id,provider_ref,kind,status,cents)
    values(booking,new.id,case when tg_table_name='refunds' then 'refund' else 'chargeback' end,new.status,new.amount)
    returning id into change_id;
  if tg_table_name='refunds' then
    select * into support_case from trust_ops.cases where refund_job=new.job_id;
    if support_case.id is not null then perform trust_ops.notify_case(support_case,change_id,null); end if;
  end if;
  return new;
end;
$$;
create trigger trust_refund_transition after insert or update of status on stripe_sandbox.refunds
  for each row execute function trust_ops.provider_transition();
create trigger trust_dispute_transition after insert or update of status on stripe_sandbox.disputes
  for each row execute function trust_ops.provider_transition();
revoke execute on function trust_ops.provider_transition() from public,anon,authenticated,service_role;

create or replace function trust_ops.timeline(wanted uuid) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.at,x.kind,x.status),'[]'::jsonb) from (
   select e.created_at as at,e.kind,e.new_status::text as status,null::integer as cents
     from public.booking_events e where e.request_id=wanted
   union all
   select c.recorded_at,'capture',c.disposition,c.gross from stripe_sandbox.charges c where c.booking_id=wanted
   union all
   select j.created_at,'refund_requested',j.status,(j.input->>'amount')::integer from stripe_sandbox.jobs j
      join stripe_sandbox.charges c on c.id=j.input->>'charge' where c.booking_id=wanted and j.operation='refund'
   union all
   select h.at,h.kind,h.status,h.cents from trust_ops.provider_history h where h.booking_id=wanted
 ) x;
$$;

create or replace function trust_ops.notify_case(c trust_ops.cases, event uuid, actor uuid) returns void
language plpgsql set search_path='' as $$
declare r record;
begin
  if c.opened_by is distinct from actor then perform trust_ops.notify(c.opened_by,event,'case',c.id); end if;
  if trust_ops.case_is_financial(c.kind) then
    select b.owner_id, br.customer_id into r from public.booking_requests br
    join public.businesses b on b.id=br.business_id where br.id=c.booking_id;
    if r.customer_id is distinct from actor then perform trust_ops.notify(r.customer_id,event,'case',c.id); end if;
    if r.owner_id is distinct from actor then perform trust_ops.notify(r.owner_id,event,'case',c.id); end if;
  end if;
end;
$$;
