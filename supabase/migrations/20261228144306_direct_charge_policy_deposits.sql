create function booking_engine.policy_deposit(total integer, terms jsonb) returns integer
language sql immutable set search_path='' as $$
  with configured as (select least(total,case when terms ? 'deposit_cents' then (terms->>'deposit_cents')::int
    when terms ? 'deposit_percent' then round(total::numeric*(terms->>'deposit_percent')::int/100)::int
    else case when total between 5001 and 5049 then total-50 else least(total,5000) end end) as deposit)
  select case when total-deposit between 1 and 49 then total else deposit end from configured;
$$;

create function stripe_sandbox.apply_policy_deposit() returns trigger
language plpgsql security definer set search_path='' as $$
declare terms jsonb;
begin
  if exists(select from stripe_sandbox.payment_routes where booking_id=new.booking_id and architecture='direct_v1') then
    select policy into terms from booking_engine.quote_guidance where quote_id=new.quote_id;
    if terms ? 'deposit_cents' or terms ? 'deposit_percent' then
      new.deposit:=booking_engine.policy_deposit(new.labor+new.materials,terms);
    end if;
  end if;
  return new;
end $$;
create trigger apply_policy_deposit before insert on stripe_sandbox.snapshots
for each row execute function stripe_sandbox.apply_policy_deposit();

create function stripe_sandbox.preview_policy_deposit(wanted uuid, quote uuid, customer uuid, merchant text)
returns integer language sql stable security definer set search_path='' as $$
  select booking_engine.policy_deposit(q.labor_cents+q.materials_cents,g.policy)
  from public.booking_quotes q join public.booking_requests r on r.id=q.request_id
    join booking_engine.quote_guidance g on g.quote_id=q.id
    join stripe_sandbox.merchant_accounts m on m.business_id=r.business_id and m.account_id=merchant
  where q.id=quote and r.id=wanted and r.customer_id=customer and (g.policy ? 'deposit_cents' or g.policy ? 'deposit_percent');
$$;
revoke execute on function booking_engine.policy_deposit(integer,jsonb),stripe_sandbox.apply_policy_deposit(),
 stripe_sandbox.preview_policy_deposit(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function stripe_sandbox.preview_policy_deposit(uuid,uuid,uuid,text) to beauty_sandbox_worker;
