create or replace function favored_legal.protect_sandbox_business() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select from favored_legal.hosted_sandbox_businesses where business_id = old.id)
      and ((new.visibility <> 'invite_only' and not (
        new.visibility = 'public' and old.is_demo and new.is_demo
      )) or new.owner_id <> old.owner_id
        or (new.status = 'published' and not exists (
          select from stripe_sandbox.merchant_enrollments e
          join stripe_sandbox.merchant_accounts m on m.business_id=e.business_id and m.account_id=e.account_id
          join auth.users u on u.id=new.owner_id and u.email_confirmed_at is not null
          join favored_legal.hosted_sandbox_professionals p on p.email=lower(u.email) and p.revoked_at is null
          where e.business_id=new.id
        ))) then
    raise exception 'Sandbox workspaces require an enrolled merchant. Public booking is available for demo workspaces. Marketplace listing and reassignment are unavailable.' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- The existing designated Demo Test workspace was approved for public sandbox booking.
update public.businesses b
set visibility='public'
where b.id='70a941d1-d0ed-4975-9ada-1c7b7e642a66' and b.is_demo
  and b.status='published' and b.visibility='invite_only'
  and exists (
    select from stripe_sandbox.merchant_accounts m where m.business_id=b.id
      and m.account_id='acct_1UsRAIPVE00Wpbwl'
  );
