-- Hosted sandbox UI support. Registration is owner-scoped and does not expose
-- stripe_sandbox tables or auth.users to the application client.
alter table stripe_sandbox.charges add column if not exists receipt_url text;
grant update (balance_txn,external_refunded,receipt_url) on stripe_sandbox.charges to beauty_sandbox_worker;

create or replace function public.stripe_sandbox_register_seller(wanted_account text)
returns boolean
language plpgsql security definer set search_path='' as $$
declare business uuid;
begin
  if auth.uid() is null or wanted_account !~ '^acct_[A-Za-z0-9]+$' then
    raise exception 'A sandbox connected account and signed-in owner are required.' using errcode='42501';
  end if;
  select b.id into business from public.businesses b
    where b.owner_id=auth.uid() and b.status<>'suspended' order by b.created_at limit 1;
  if business is null then return false; end if;
  insert into stripe_sandbox.sellers(business_id,account_id,active,standard_after,paused_reason)
    values(business,wanted_account,false,clock_timestamp(),'Complete Stripe sandbox onboarding, then refresh readiness.')
    on conflict (business_id) do update set account_id=excluded.account_id,active=false,
      standard_after=excluded.standard_after,paused_reason=excluded.paused_reason;
  return true;
end $$;

create or replace function public.stripe_sandbox_set_seller_status(wanted_account text, ready boolean, reason text)
returns boolean
language plpgsql security definer set search_path='' as $$
declare business uuid;
begin
  if auth.uid() is null or wanted_account !~ '^acct_[A-Za-z0-9]+$' then
    raise exception 'A sandbox connected account and signed-in owner are required.' using errcode='42501';
  end if;
  select b.id into business from public.businesses b
    join stripe_sandbox.sellers s on s.business_id=b.id and s.account_id=wanted_account
    where b.owner_id=auth.uid() and b.status<>'suspended' limit 1;
  if business is null then return false; end if;
  update stripe_sandbox.sellers set active=ready,
    paused_reason=case when ready then null else left(coalesce(nullif(trim(reason),''),'Stripe sandbox onboarding is incomplete.'),500) end
    where business_id=business and account_id=wanted_account;
  return true;
end $$;

revoke all on function public.stripe_sandbox_register_seller(text) from public,anon;
revoke all on function public.stripe_sandbox_set_seller_status(text,boolean,text) from public,anon;
grant execute on function public.stripe_sandbox_register_seller(text) to authenticated;
grant execute on function public.stripe_sandbox_set_seller_status(text,boolean,text) to authenticated;
