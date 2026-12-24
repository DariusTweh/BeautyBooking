-- Hosted Stripe sandbox receiver and restricted worker role.
-- The Edge Function authenticates Stripe; this wrapper authenticates the Edge Function.
do $$
begin
  if not exists (select from pg_roles where rolname='beauty_sandbox_worker') then
    create role beauty_sandbox_worker nologin noinherit nobypassrls;
  else
    alter role beauty_sandbox_worker nologin noinherit nobypassrls;
  end if;
end $$;

create or replace function public.stripe_sandbox_webhook_ingest(
  provider_event text, event_kind text, account_id text, object_id text,
  provider_created bigint, platform_account text
) returns boolean
language plpgsql security definer set search_path='' as $$
declare existing stripe_sandbox.inbox;
begin
  if current_setting('request.jwt.claim.role',true)<>'service_role' then
    raise exception 'Service role is required for the Stripe webhook receiver.' using errcode='42501';
  end if;
  if provider_event !~ '^evt_[A-Za-z0-9_]{3,255}$' or object_id !~ '^[A-Za-z0-9_]{3,255}$' or
     account_id !~ '^acct_[A-Za-z0-9]+$' or platform_account !~ '^acct_[A-Za-z0-9]+$' or provider_created<1 then
    raise exception 'Invalid Stripe event identity.' using errcode='22023';
  end if;
  if event_kind not in (
    'checkout.session.completed','checkout.session.expired','payment_intent.succeeded','payment_intent.payment_failed',
    'charge.refunded','refund.created','refund.updated','refund.failed','charge.dispute.created','charge.dispute.updated',
    'charge.dispute.closed','charge.dispute.funds_withdrawn','charge.dispute.funds_reinstated','transfer.created',
    'transfer.updated','transfer.reversed','payout.created','payout.updated','payout.paid','payout.failed','payout.canceled'
  ) then return false; end if;
  if account_id<>platform_account and not exists(select from stripe_sandbox.sellers where stripe_sandbox.sellers.account_id=account_id) then
    return false;
  end if;
  insert into stripe_sandbox.inbox(id,kind,account_id,object_id,provider_created)
    values(provider_event,event_kind,account_id,object_id,provider_created)
    on conflict(id) do nothing;
  select * into existing from stripe_sandbox.inbox where id=provider_event;
  if existing.kind<>event_kind or existing.account_id<>account_id or existing.object_id<>object_id or existing.provider_created<>provider_created then
    raise exception 'Conflicting Stripe event identity.' using errcode='22023';
  end if;
  return true;
end $$;
revoke all on function public.stripe_sandbox_webhook_ingest(text,text,text,text,bigint,text) from public,anon,authenticated,service_role;
grant execute on function public.stripe_sandbox_webhook_ingest(text,text,text,text,bigint,text) to service_role;
