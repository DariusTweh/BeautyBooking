-- Separate deposit sponsorship from an explicit balance sponsorship. Existing
-- deposit coverage remains unchanged; this authorization has its own amount cap.
create table group_pay.balance_sponsorships (
  event_id uuid not null,
  guest_id uuid not null,
  authorized_by uuid not null references auth.users(id),
  principal_limit integer not null check(principal_limit between 50 and 1000000),
  authorized_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  primary key(event_id,guest_id),
  foreign key(event_id,guest_id) references group_ops.guests(event_id,id)
);
alter table group_pay.balance_sponsorships enable row level security;
revoke all on group_pay.balance_sponsorships from public,anon,authenticated,service_role;


create function public.group_payment_balance_sponsor(wanted uuid, place uuid, cents integer, enabled boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans;
begin
  select * into e from group_ops.events where id=wanted for update;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  if actor is null or e.organizer_id is distinct from actor or p.state not in ('confirmed','provisional')
    or cents is null or cents not between 50 and 1000000
    or not exists(select from group_pay.obligations o join group_ops.guests g on g.id=o.guest_id and g.requested
      join group_pay.quote_consents consent on consent.quote_id=o.quote_id and consent.guest_id=o.guest_id
      where o.quote_id=p.quote_id and o.guest_id=place and o.phase='balance') then
    raise exception 'A separate balance sponsorship cannot be authorized for this place.' using errcode='42501';
  end if;
  if exists(select from group_pay.checkouts k join group_pay.checkout_lines l on l.checkout_id=k.id
    where k.event_id=wanted and k.payer_id=actor and k.phase='balance' and k.state in ('creating','open') and l.guest_id=place) then
    raise exception 'An active checkout already reserves this balance.' using errcode='22023';
  end if;
  if enabled then
    insert into group_pay.balance_sponsorships(event_id,guest_id,authorized_by,principal_limit)
      values(wanted,place,actor,cents) on conflict(event_id,guest_id) do update set
        authorized_by=excluded.authorized_by,principal_limit=excluded.principal_limit,
        authorized_at=clock_timestamp(),revoked_at=null;
  else
    update group_pay.balance_sponsorships set revoked_at=clock_timestamp()
      where event_id=wanted and guest_id=place and authorized_by=actor and revoked_at is null;
  end if;
  return true;
end $$;
revoke all on function public.group_payment_balance_sponsor(uuid,uuid,integer,boolean) from public,anon,service_role;
grant execute on function public.group_payment_balance_sponsor(uuid,uuid,integer,boolean) to authenticated;
notify pgrst, 'reload schema';

create or replace function group_pay.prepare_checkout(wanted uuid, installment text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans; q group_ops.quotes; g group_ops.guests;
  previous group_pay.checkouts; created uuid; item record; due integer; fee_due integer; total integer:=0; allowed boolean; cutoff timestamptz;
  sponsor group_pay.coverage; sponsored integer; own_place uuid; balance_cap integer;
begin
  if installment not in ('deposit','balance') then raise exception 'Invalid installment.' using errcode='22023'; end if;
  select * into e from group_ops.events where id=wanted for update;
  select * into p from group_pay.plans where quote_id=e.accepted_quote for update;
  select * into q from group_ops.quotes where id=e.accepted_quote;
  cutoff:=case when installment='deposit' then p.deadline else q.ends_at+interval '7 days' end;
  if p.quote_id is null or cutoff<=clock_timestamp() or e.status not in ('confirmed','completed') or
    not ((installment='deposit' and p.state='provisional') or (installment='balance' and p.state='confirmed')) then
    raise exception 'The group payment window is closed.' using errcode='22023';
  end if;
  if q.merchant_account_id is null and not exists(select from stripe_sandbox.sellers s where s.business_id=e.business_id and s.active and s.paused_reason is null) then
    raise exception 'This professional is not ready for sandbox payments.' using errcode='22023';
  end if;
  if actor is distinct from e.organizer_id then
    select * into g from group_ops.guests where event_id=wanted and guest_user=actor;
    if (installment='deposit' and p.mode<>'guests') or g.id is null then raise exception 'Payment access denied.' using errcode='42501'; end if;
  end if;
  if actor=e.organizer_id then
    select r.guest_id into own_place from group_pay.representatives r
      where r.event_id=wanted and r.actor_id=actor and r.authority='self';
  end if;
  select * into previous from group_pay.checkouts where event_id=wanted and quote_id=p.quote_id and payer_id=actor
    and phase=installment and state in ('creating','open') and expires_at>clock_timestamp()
    order by created_at desc limit 1;
  if previous.id is not null then return jsonb_build_object('id',previous.id,'cents',previous.cents,'expiresAt',previous.expires_at); end if;
  if q.merchant_account_id is not null then
    -- An unbound attempt has never returned a Stripe URL to a customer.
    update group_pay.checkouts set state='expired' where event_id=wanted and state='creating'
      and session_id is null and expires_at<=clock_timestamp();
  end if;
  insert into group_pay.checkouts(event_id,quote_id,payer_id,phase,cents,expires_at)
    values(wanted,p.quote_id,actor,installment,50,least(cutoff,clock_timestamp()+interval '15 minutes')) returning id into created;
  for item in select * from group_pay.obligations where quote_id=p.quote_id and
    (phase=installment or (installment='deposit' and phase='protection')) order by guest_id nulls first loop
    allowed:=case when item.phase='protection' then actor=e.organizer_id
      when installment='deposit' and p.mode='organizer' then actor=e.organizer_id
      when installment='balance' and actor=e.organizer_id then item.guest_id is not distinct from own_place and own_place is not null
        or exists(select from group_pay.balance_sponsorships s where s.event_id=wanted and s.guest_id=item.guest_id and s.authorized_by=actor and s.revoked_at is null)
      when actor=e.organizer_id then item.guest_id is not distinct from own_place and own_place is not null
        or (installment='deposit' and exists(select from group_pay.coverage c
          where c.event_id=wanted and c.guest_id=item.guest_id and c.revoked_at is null))
      else item.guest_id=g.id end;
    if not allowed then continue; end if;
    if q.merchant_account_id is not null and not exists(
      select from group_pay.quote_consents consent join group_ops.guests guest on guest.id=consent.guest_id
      where consent.quote_id=p.quote_id and consent.guest_id=item.guest_id and guest.requested
    ) then continue; end if;
    if installment='balance' and item.guest_id is not null and not exists(
      select from group_pay.completions c where c.event_id=wanted and c.guest_id=item.guest_id) then continue; end if;
    if q.merchant_account_id is not null and installment='balance' and exists(
      select from group_pay.external_balances x where x.event_id=wanted and x.guest_id=item.guest_id
        and x.quote_id=p.quote_id and x.status in ('reported','contested')
    ) then continue; end if;
    due:=greatest(item.cents-group_pay.paid(wanted,item.guest_id,item.phase),0);
    fee_due:=greatest(item.booking_fee_cents-group_pay.fee_paid(wanted,item.guest_id),0);
    if q.merchant_account_id is not null and actor=e.organizer_id and item.guest_id is distinct from own_place then
      if installment='balance' then
        select s.principal_limit into balance_cap from group_pay.balance_sponsorships s
          where s.event_id=wanted and s.guest_id=item.guest_id and s.authorized_by=actor and s.revoked_at is null;
        if not found then continue; end if;
        select coalesce(sum(a.cents),0)::int into sponsored from group_pay.allocations a
          join group_pay.charges c on c.id=a.charge_id where a.event_id=wanted and a.guest_id=item.guest_id
            and a.payer_id=actor and a.phase='balance' and c.disposition='accepted';
        due:=least(due,greatest(balance_cap-sponsored,0));
        fee_due:=0;
      else
        select * into sponsor from group_pay.coverage where event_id=wanted and guest_id=item.guest_id and revoked_at is null;
      end if;
      if installment='deposit' then
        if not sponsor.includes_fee then fee_due:=0; end if;
        if sponsor.principal_limit is not null then
          select coalesce(sum(a.cents),0)::int into sponsored from group_pay.allocations a
            join group_pay.charges c on c.id=a.charge_id
            where a.event_id=wanted and a.guest_id=item.guest_id and a.payer_id=actor
              and a.phase='deposit' and c.disposition='accepted';
          due:=least(due,greatest(sponsor.principal_limit-sponsored,0));
        end if;
      end if;
    end if;
    if due+fee_due>0 then
      if q.merchant_account_id is not null and exists(
        select from group_pay.checkout_lines l join group_pay.checkouts ck on ck.id=l.checkout_id
        where ck.event_id=wanted and ck.state in ('creating','open','review','refund_due') and ck.id<>created
          and l.guest_id is not distinct from item.guest_id and l.phase=item.phase
      ) then raise exception 'Another checkout is reserving this obligation.' using errcode='22023'; end if;
      insert into group_pay.checkout_lines(checkout_id,guest_id,phase,cents,booking_fee_cents)
        values(created,item.guest_id,item.phase,due,fee_due);
      total:=total+due+fee_due;
    end if;
  end loop;
  if total<50 then raise exception 'No eligible installment of at least 50 cents is due.' using errcode='22023'; end if;
  update group_pay.checkouts set cents=total where id=created;
  return jsonb_build_object('id',created,'cents',total,'expiresAt',(select expires_at from group_pay.checkouts where id=created));
end $$;
