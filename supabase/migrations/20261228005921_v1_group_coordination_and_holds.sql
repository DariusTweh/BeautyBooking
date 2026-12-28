alter table group_pay.charges add column receipt_url text check(receipt_url like 'https://pay.stripe.com/%');
grant update(receipt_url) on group_pay.charges to beauty_sandbox_worker;

create or replace function platform_ops.group_event_notify() returns trigger
language plpgsql security definer set search_path='' as $$
declare stylist uuid; purpose text;
begin
  purpose:=case when new.status='confirmed' and old.status is distinct from new.status then
      case when exists(select from group_ops.quotes q where q.id=new.accepted_quote and q.merchant_account_id is not null)
        then 'modification' else 'confirmation' end
    when new.status='cancelled' and old.status is distinct from new.status then 'cancellation'
    when new.revision is distinct from old.revision then 'modification'
    else null end;
  if purpose is null then return new; end if;
  select owner_id into stylist from public.businesses where id=new.business_id;
  perform platform_ops.enqueue_notification(new.organizer_id,'email',purpose,'group-event:'||new.id||':'||new.revision||':'||purpose||':organizer',
    jsonb_build_object('group_event_id',new.id,'status',new.status,'revision',new.revision));
  perform platform_ops.enqueue_notification(stylist,'email',purpose,'group-event:'||new.id||':'||new.revision||':'||purpose||':stylist',
    jsonb_build_object('group_event_id',new.id,'status',new.status,'revision',new.revision));
  return new;
end $$;

create function platform_ops.group_confirmed(agreement uuid) returns void
language plpgsql security definer set search_path='' as $$
declare e group_ops.events; party uuid; item record; notice uuid; stylist uuid;
begin
  select event.* into e from group_pay.plans p join group_ops.quotes q on q.id=p.quote_id
  join group_ops.events event on event.id=p.event_id and event.accepted_quote=q.id
  where p.quote_id=agreement and p.state='confirmed' and event.status='confirmed' and q.merchant_account_id is not null;
  if e.id is null then return; end if;
  select owner_id into stylist from public.businesses where id=e.business_id;
  for party in select e.organizer_id union select stylist union
    select c.actor_id from group_pay.quote_consents c where c.quote_id=agreement
  loop
    perform platform_ops.enqueue_notification(party,'email','confirmation',
      'direct-group-confirmed:'||agreement||':'||party,jsonb_build_object('group_event_id',e.id,'kind','group_confirmed'));
  end loop;
  for item in select i.*,c.actor_id from group_ops.quote_items i
    join group_pay.quote_consents c on c.quote_id=i.quote_id and c.guest_id=i.guest_id
    join group_ops.guests g on g.id=i.guest_id and g.requested
    where i.quote_id=agreement and btrim(i.prep)<>'' and i.starts_at-interval '24 hours'>clock_timestamp()
  loop
    notice:=platform_ops.enqueue_notification(item.actor_id,'email','appointment_reminder',
      'direct-group-prep:'||agreement||':'||item.guest_id,
      jsonb_build_object('group_event_id',e.id,'quote_id',agreement,'guest_id',item.guest_id,'reminder_kind','group_preparation',
        'reminder_text',to_char(item.starts_at at time zone e.timezone,'FMDay, FMMonth FMDD at HH12:MI AM')||' ('||e.timezone||')'||E'\n'||item.prep));
    update platform_ops.notification_outbox set next_attempt_at=item.starts_at-interval '24 hours' where id=notice and status='queued';
  end loop;
end $$;

create function platform_ops.group_plan_notify() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.state='confirmed' and old.state is distinct from new.state then
    perform platform_ops.group_confirmed(new.quote_id);
  end if;
  return new;
end $$;
create trigger notify_group_funding after update of state on group_pay.plans for each row execute function platform_ops.group_plan_notify();

create function platform_ops.group_capture_notify() returns trigger
language plpgsql security definer set search_path='' as $$
declare attempt group_pay.checkouts;
begin
  if new.disposition<>'accepted' then return new; end if;
  select k.* into attempt from group_pay.checkouts k join group_ops.quotes q on q.id=k.quote_id
    where k.id=new.checkout_id and q.merchant_account_id is not null;
  if attempt.id is not null then
    perform platform_ops.enqueue_notification(attempt.payer_id,'email','payment_status','direct-group-payment:'||new.id,
      jsonb_build_object('group_event_id',attempt.event_id,'kind','group_payment_received'));
  end if;
  return new;
end $$;
create trigger notify_group_capture after insert on group_pay.charges for each row execute function platform_ops.group_capture_notify();
revoke execute on function platform_ops.group_confirmed(uuid),platform_ops.group_plan_notify(),platform_ops.group_capture_notify()
  from public,anon,authenticated,service_role;

create or replace function platform_ops.reminder_send_allowed(wanted uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare item platform_ops.notification_outbox; eligible boolean;
begin
  select * into item from platform_ops.notification_outbox where id=wanted for update;
  if item.status is distinct from 'sending' or item.purpose is distinct from 'appointment_reminder' then return false; end if;
  if item.payload->>'reminder_kind'='group_preparation' then
    select exists(
      select from group_ops.events e join group_pay.plans p on p.quote_id=e.accepted_quote
      join group_ops.quote_items i on i.quote_id=p.quote_id
      join group_ops.guests g on g.id=i.guest_id and g.requested
      join group_pay.quote_consents c on c.quote_id=p.quote_id and c.guest_id=i.guest_id
      where e.id::text=item.payload->>'group_event_id' and i.guest_id::text=item.payload->>'guest_id'
        and p.quote_id::text=item.payload->>'quote_id' and e.status='confirmed'
        and p.state='confirmed' and i.starts_at>clock_timestamp() and c.actor_id=item.recipient
        and not exists(select from platform_ops.notification_preferences n where n.user_id=item.recipient and not n.email_enabled)
    ) into eligible;
  else
  select exists(
    select 1 from public.booking_requests r join public.bookings b on b.id=r.id
    where r.id::text=item.payload->>'booking_id' and b.active_quote_id::text=item.payload->>'quote_id'
      and r.customer_id=item.recipient
      and (case when item.payload->>'reminder_kind'='balance' then r.status='completed' and platform_ops.booking_balance_open(r.id)
        else r.status='confirmed' and b.starts_at>clock_timestamp() end)
      and not exists(select 1 from platform_ops.notification_preferences p where p.user_id=item.recipient and not p.email_enabled)
  ) into eligible;
  end if;
  if not eligible then
    update platform_ops.notification_outbox set status='cancelled',updated_at=clock_timestamp() where id=wanted;
  end if;
  return eligible;
end;
$$;

create or replace function group_pay.prepare_checkout(wanted uuid, installment text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans; q group_ops.quotes; g group_ops.guests;
  previous group_pay.checkouts; created uuid; item record; due integer; fee_due integer; total integer:=0; allowed boolean; cutoff timestamptz;
  sponsor group_pay.coverage; sponsored integer;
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
    if p.mode<>'guests' or g.id is null then raise exception 'Payment access denied.' using errcode='42501'; end if;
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
      when p.mode='organizer' then actor=e.organizer_id
      when actor=e.organizer_id then exists(select from group_pay.coverage c where c.event_id=wanted and c.guest_id=item.guest_id and c.revoked_at is null)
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
    if q.merchant_account_id is not null and actor=e.organizer_id and p.mode='guests' then
      select * into sponsor from group_pay.coverage where event_id=wanted and guest_id=item.guest_id and revoked_at is null;
      if installment='balance' and not sponsor.includes_balance then continue; end if;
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

create or replace function group_pay.read(wanted uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=booking_engine.actor(); e group_ops.events; p group_pay.plans; q group_ops.quotes;
  role_name text; own_guest uuid;
begin
  select * into e from group_ops.events where id=wanted;
  role_name:=group_ops.role_for(e,actor);
  if role_name is null then return null; end if;
  select * into p from group_pay.plans where quote_id=e.accepted_quote;
  select * into q from group_ops.quotes where id=e.accepted_quote;
  if role_name='guest' then select id into own_guest from group_ops.guests where event_id=wanted and guest_user=actor; end if;
  return jsonb_build_object('mode',p.mode,'state',p.state,'deadline',p.deadline,
    'recoveryUntil',q.ends_at+interval '7 days',
    'externalAllowed',q.acquisition_source='direct' and not exists(select from group_pay.marketplace_evidence m
      where m.event_id=wanted and m.qualified and not m.disputed),
    'policy', (select jsonb_build_object('version',pol.policy_version,'fullRefundBefore',pol.full_refund_before)
      from group_pay.policies pol where pol.quote_id=e.accepted_quote),
    'direct',q.merchant_account_id is not null,'quoteId',q.id,
    'fee',case when role_name='guest' then null else q.protection_cents end,
    'feePaid',case when role_name='guest' then null when q.merchant_account_id is null then group_pay.paid(wanted,null,'protection')
      else (select coalesce(sum(group_pay.fee_paid(wanted,o.guest_id)),0) from group_pay.obligations o
        where o.quote_id=p.quote_id and o.phase='deposit') end,
    'receipts',coalesce((select jsonb_agg(jsonb_build_object('amount',c.cents,'phase',k.phase,
        'url',c.receipt_url,'refunded',c.refunded_cents) order by c.recorded_at)
      from group_pay.checkouts k join group_pay.charges c on c.checkout_id=k.id
      join group_ops.quotes original on original.id=k.quote_id
      where k.event_id=wanted and k.payer_id=actor and original.merchant_account_id is not null
        and c.disposition='accepted'),'[]'::jsonb),
    'cases',coalesce((select jsonb_agg(jsonb_build_object('guest',c.guest_id,'outcome',c.outcome,'status',c.status,
      'deposit',c.deposit_cents,'fee',case when role_name='guest' then null else c.fee_cents end) order by c.created_at)
      from group_pay.cancellation_cases c where c.event_id=wanted and (role_name<>'guest' or c.guest_id=own_guest)),'[]'::jsonb),
    'guests',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,
      'deposit',o.cents,'depositPaid',group_pay.paid(wanted,g.id,'deposit'),
      'bookingFee',o.booking_fee_cents,'bookingFeePaid',group_pay.fee_paid(wanted,g.id),
      'accepted',exists(select from group_pay.quote_consents consent where consent.quote_id=q.id and consent.guest_id=g.id),
      'mayAttest',role_name='organizer' and g.guest_user is null and g.requested and not exists(
        select from group_ops.guest_links l where l.guest_id=g.id and l.revoked_at is null and l.expires_at>clock_timestamp()),
      'authority',(select r.authority from group_pay.representatives r where r.event_id=wanted and r.guest_id=g.id and r.actor_id=actor),
      'mayAccept',g.requested and (g.guest_user=actor or (g.guest_user is null and exists(
        select from group_pay.representatives r where r.event_id=wanted and r.guest_id=g.id and r.actor_id=actor))),
      'balance',(select cents from group_pay.obligations where quote_id=p.quote_id and guest_id=g.id and phase='balance'),
      'balancePaid',group_pay.paid(wanted,g.id,'balance'),
      'externalPaid',coalesce((select sum(x.cents) from group_pay.external_balances x
        where x.event_id=wanted and x.guest_id=g.id and x.status='confirmed'),0),
      'externalStatus',(select x.status from group_pay.external_balances x where x.event_id=wanted
        and x.guest_id=g.id and x.quote_id=p.quote_id),
      'dueAt',(select c.completed_at from group_pay.completions c where c.event_id=wanted and c.guest_id=g.id),
      'completed',exists(select from group_pay.completions where event_id=wanted and guest_id=g.id),
      'covered',exists(select from group_pay.coverage where event_id=wanted and guest_id=g.id and revoked_at is null)) order by i.position)
      from group_ops.quote_items i join group_ops.guests g on g.id=i.guest_id
      join group_pay.obligations o on o.quote_id=i.quote_id and o.guest_id=i.guest_id and o.phase='deposit'
      where i.quote_id=p.quote_id and (role_name<>'guest' or g.id=own_guest)),'[]'::jsonb));
end $$;
