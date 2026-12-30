-- The original payment snapshot, provider charges and accepted policy remain authoritative.
alter table public.booking_settings add column balance_methods text[] not null default array['card','cash']
  check (cardinality(balance_methods) between 1 and 6 and array_position(balance_methods,null) is null
    and balance_methods <@ array['card','cash','cash_app','zelle','venmo','other']);
alter table stripe_sandbox.snapshots add column balance_methods text[] not null default array['card','cash'];

create function booking_engine.freeze_balance_methods() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  new.balance_methods:=coalesce((select balance_methods from public.booking_settings where business_id=new.business_id),array['card','cash']);
  return new;
end $$;
create trigger freeze_balance_methods before insert on stripe_sandbox.snapshots
for each row execute function booking_engine.freeze_balance_methods();

create function public.favored_balance_methods(wanted_slug text, private_link boolean default false) returns text[]
language sql stable security definer set search_path='' as $$
  select coalesce(s.balance_methods,array['card','cash']) from public.businesses b
  left join public.booking_settings s on s.business_id=b.id
  where b.slug=wanted_slug and exists(select from public.booking_menu(wanted_slug,private_link));
$$;

create function public.favored_save_balance_methods(methods text[]) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  if methods is null or cardinality(methods) not between 1 and 6 or array_position(methods,null) is not null
    or not methods <@ array['card','cash','cash_app','zelle','venmo','other'] then
    raise exception 'Select at least one supported balance method.' using errcode='22023';
  end if;
  insert into public.booking_settings(business_id,balance_methods)
    select b.id,array(select distinct m from unnest(methods) as m order by m)
    from public.businesses b where b.owner_id=actor and b.status<>'suspended'
    on conflict(business_id) do update set balance_methods=excluded.balance_methods;
  if not found then raise exception 'Payment settings are unavailable.' using errcode='42501'; end if;
end $$;

create table booking_engine.invoice_adjustments (
  id uuid primary key,
  booking_id uuid not null references public.bookings(id),
  kind text not null check (kind in ('service','discount')),
  description text not null check (length(btrim(description)) between 1 and 160),
  reason text not null check (length(btrim(reason)) between 1 and 500),
  cents integer not null check (cents between 1 and 1000000),
  duration_minutes integer not null default 0 check (duration_minutes between 0 and 720),
  state text not null check (state in ('proposed','verbal','approved','declined','withdrawn','disputed','waived','applied')),
  agreement text not null check (agreement in ('digital','verbal','professional_credit')),
  agreed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  addon_id uuid,
  case_id uuid references trust_ops.cases,
  responded_at timestamptz,
  responded_by uuid
);
create index invoice_adjustments_booking on booking_engine.invoice_adjustments(booking_id,created_at,id);

create table booking_engine.invoice_external_payments (
  id uuid primary key,
  booking_id uuid not null references public.bookings(id),
  cents integer not null check (cents between 1 and 1000000),
  method text not null check (method in ('cash','cash_app','zelle','venmo','other')),
  note text not null check (length(note)<=300),
  occurred_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null,
  state text not null default 'reported' check (state in ('reported','confirmed','disputed','withdrawn')),
  case_id uuid references trust_ops.cases,
  responded_at timestamptz,
  responded_by uuid,
  reverses uuid references booking_engine.invoice_external_payments
);
create index invoice_external_booking on booking_engine.invoice_external_payments(booking_id,created_at,id);

create table booking_engine.invoice_method_changes (
  id uuid primary key,
  booking_id uuid not null references public.bookings(id),
  methods text[] not null,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  state text not null default 'proposed' check(state in ('proposed','approved','declined','withdrawn')),
  responded_by uuid,
  responded_at timestamptz
);
create unique index invoice_one_pending_methods on booking_engine.invoice_method_changes(booking_id) where state='proposed';
create index invoice_method_changes_booking on booking_engine.invoice_method_changes(booking_id,created_at);
alter table booking_engine.invoice_method_changes enable row level security;
revoke all on booking_engine.invoice_method_changes from public,anon,authenticated,service_role;

create table booking_engine.invoice_history (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings(id),
  event text not null,
  created_at timestamptz not null default clock_timestamp(),
  invoice jsonb not null
);
create index invoice_history_booking on booking_engine.invoice_history(booking_id,id desc);

alter table booking_engine.invoice_adjustments enable row level security;
alter table booking_engine.invoice_external_payments enable row level security;
alter table booking_engine.invoice_history enable row level security;
revoke all on booking_engine.invoice_adjustments,booking_engine.invoice_external_payments,booking_engine.invoice_history
  from public,anon,authenticated,service_role;

-- Additional settlements use the existing checkout and provider charge tables.
alter table stripe_sandbox.checkouts add column invoice_revision text, add column invoice_details jsonb;
alter table stripe_sandbox.charges add column invoice_settlement boolean not null default false;
drop index stripe_sandbox.stripe_one_active_checkout;
create unique index stripe_one_active_checkout on stripe_sandbox.checkouts(snapshot_id,phase)
where status in ('creating','open','review') or (status='captured' and phase='deposit');
drop index stripe_sandbox.stripe_checkout_accepted_phase;
create unique index stripe_checkout_accepted_phase on stripe_sandbox.charges(booking_id,phase)
where disposition='accepted' and not invoice_settlement;
create unique index stripe_invoice_accepted_checkout on stripe_sandbox.charges(checkout_id)
where disposition='accepted' and invoice_settlement;

create function booking_engine.individual_invoice(wanted uuid) returns jsonb
language sql stable set search_path='' as $$
  with base as (
    select s.*,r.status,b.starts_at,b.ends_at,b.active_quote_id,
      q.selected_add_ons, x.reported_balance_cents as legacy_external,x.balance_method,
      x.disputed_at as completion_dispute,r.service_name
    from stripe_sandbox.snapshots s
    join stripe_sandbox.payment_routes route on route.booking_id=s.booking_id and route.architecture='direct_v1'
    join public.booking_requests r on r.id=s.booking_id join public.bookings b on b.id=r.id
    join public.booking_quotes q on q.id=s.quote_id
    join stripe_sandbox.checkouts k on k.snapshot_id=s.id and k.phase='deposit'
    join stripe_sandbox.charges c on c.checkout_id=k.id and c.phase='deposit' and c.disposition='accepted'
    left join booking_engine.v1_completion x on x.booking_id=b.id
    where s.booking_id=wanted
  ), amounts as (
    select b.*, a.items, e.items as external_items, p.items as provider_items,
      b.labor+b.materials as original,
      a.adjustments,a.discounts,a.verbal,
      (coalesce(b.legacy_external,0)+e.net)::integer as external_paid,
      p.deposited,p.balance_paid,p.refunds,
      coalesce(l.amount_cents,0) as assessed_late_fee,l.state as late_state,
      coalesce((select m.methods from booking_engine.invoice_method_changes m where m.booking_id=wanted
        and m.state='approved' order by m.responded_at desc,m.id desc limit 1),b.balance_methods) as agreed_methods,
      (select jsonb_build_object('id',m.id,'methods',m.methods,'created_at',m.created_at)
        from booking_engine.invoice_method_changes m where m.booking_id=wanted and m.state='proposed') as method_proposal,
      case when l.state in ('assessment','reviewed') and b.status='completed' then l.amount_cents else 0 end as late_fee,
      a.disputed+case when l.state='disputed' then l.amount_cents else 0 end as disputed_cents,
      a.disputed>0 or e.disputed or coalesce(l.state='disputed',false) or b.completion_dispute is not null
        or trust_ops.financial_hold(wanted)
        or exists(select from stripe_sandbox.disputes d join stripe_sandbox.charges c on c.id=d.charge_id
          where c.booking_id=wanted and d.status not in ('won','warning_closed')) as disputed,
      b.ends_at+make_interval(mins=>a.extra_minutes) as expected_end
    from base b
    left join booking_engine.v1_late_assessments l on l.booking_id=b.booking_id and l.quote_id=b.active_quote_id
    cross join lateral (
      select coalesce(jsonb_agg(to_jsonb(x)-'booking_id' order by x.created_at,x.id),'[]') as items,
        coalesce(sum(cents) filter(where kind='service' and state in ('approved','verbal')),0)::integer as adjustments,
        coalesce(sum(cents) filter(where kind='discount' and state='applied'),0)::integer as discounts,
        coalesce(sum(cents) filter(where state='verbal'),0)::integer as verbal,
        coalesce(sum(cents) filter(where state='disputed'),0)::integer as disputed,
        coalesce(sum(duration_minutes) filter(where state in ('approved','verbal')),0)::integer as extra_minutes
      from booking_engine.invoice_adjustments x where x.booking_id=wanted
    ) a
    cross join lateral (
      select coalesce(jsonb_agg(to_jsonb(x)-'booking_id' order by x.created_at,x.id),'[]') as items,
        coalesce(sum(case when reverses is null then cents else -cents end) filter(where state<>'withdrawn'),0)::integer as net,
        coalesce(bool_or(state='disputed'),false) as disputed
      from booking_engine.invoice_external_payments x where x.booking_id=wanted
    ) e
    cross join lateral (
      select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'phase',c.phase,'gross',c.gross,
        'refunded',c.external_refunded,'disposition',c.disposition,'created_at',c.recorded_at)
        order by c.recorded_at,c.id),'[]') as items,
        coalesce(sum(greatest(0,k_snapshot.deposit-c.external_refunded+coalesce(f.refunded_cents,0))) filter(where c.disposition='accepted' and c.phase='deposit'),0)::integer as deposited,
        coalesce(sum(c.gross-c.external_refunded) filter(where c.disposition='accepted' and c.phase='balance'),0)::integer as balance_paid,
        coalesce(sum(c.external_refunded),0)::integer as refunds
      from stripe_sandbox.charges c join stripe_sandbox.checkouts k on k.id=c.checkout_id
      join stripe_sandbox.snapshots k_snapshot on k_snapshot.id=k.snapshot_id
      left join stripe_sandbox.application_fees f on f.charge_id=c.id where c.booking_id=wanted
    ) p
  ), totals as (
    select *,greatest(0,original+adjustments-discounts)+late_fee as total,
      status in ('confirmed','in_progress','completed') as active
    from amounts
  )
  select jsonb_build_object('quote_id',quote_id,'service_name',service_name,'original',original,
    'options',selected_add_ons,'methods',agreed_methods,'original_methods',balance_methods,'method_proposal',method_proposal,'deposit',deposit,'deposit_paid',deposited,'booking_fee',protection,
    'electronic_paid',balance_paid,'external_paid',external_paid,'legacy_external',coalesce(legacy_external,0),
    'adjustments',items,'external_payments',external_items,'electronic_payments',provider_items,
    'late_fee',assessed_late_fee,'late_state',late_state,'discounts',discounts,'verbal',verbal,
    'refunds',refunds,'total',total,'disputed',disputed,'disputed_cents',disputed_cents,
    'outstanding',case when active then greatest(0,total-deposited-balance_paid-external_paid) else 0 end,
    'overpayment',case when active then greatest(0,deposited+balance_paid+external_paid-total) else 0 end,
    'active',active,'card_checkout_allowed',active and (status='completed' or exists(
      select from booking_engine.v1_terms terms where terms.quote_id=totals.active_quote_id)),
    'expected_end',expected_end,
    'schedule_conflict',expected_end>ends_at and (
      exists(select from public.booking_reservations r where r.business_id=totals.business_id and r.request_id<>wanted
        and (r.status='confirmed' or (r.status='held' and r.expires_at>now())) and r.occupied && tstzrange(ends_at,expected_end,'[)'))
      or exists(select from public.manual_appointments m where m.business_id=totals.business_id and m.status='scheduled'
        and m.occupied && tstzrange(ends_at,expected_end,'[)'))),
    'reconciliation',exists(select from stripe_sandbox.charges c where c.booking_id=wanted
      and c.disposition in ('review','refund_due') and c.external_refunded<c.gross))
  from totals;
$$;

create function booking_engine.invoice_open(wanted uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select from stripe_sandbox.checkouts c join stripe_sandbox.snapshots s on s.id=c.snapshot_id
    where s.booking_id=wanted and c.phase='balance' and c.status in ('creating','open','review'));
$$;

create function public.favored_individual_invoice(wanted uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); invoice jsonb;
begin
  if trust_ops.participant(wanted,actor) is null
    and not (trust_ops.has_role(actor,'support') or trust_ops.has_role(actor,'finance') or trust_ops.has_role(actor,'legal_owner')) then
    raise exception 'Appointment unavailable.' using errcode='42501';
  end if;
  invoice:=booking_engine.individual_invoice(wanted);
  if invoice is null then return null; end if;
  return invoice||jsonb_build_object('revision',md5(invoice::text),'checkout_open',booking_engine.invoice_open(wanted),
    'history',(select coalesce(jsonb_agg(to_jsonb(h)-'booking_id' order by h.id desc),'[]')
      from (select * from booking_engine.invoice_history where booking_id=wanted order by id desc limit 30) h));
end $$;

create function booking_engine.invoice_record(wanted uuid, event_name text) returns void
language sql set search_path='' as $$
  insert into booking_engine.invoice_history(booking_id,event,invoice)
    select wanted,event_name,invoice from (select booking_engine.individual_invoice(wanted) as invoice) x
    where invoice is not null;
$$;

create function public.favored_update_invoice(wanted uuid, command text, operation uuid, payload jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); r public.booking_requests; party text; invoice jsonb;
  item booking_engine.invoice_adjustments; payment booking_engine.invoice_external_payments;
  add_on public.service_add_ons; prior_case trust_ops.cases;
  linked_case uuid; target uuid:=(payload->>'target')::uuid; studio_owner uuid; recipient uuid;
  label text:=btrim(coalesce(payload->>'description','')); reason text:=btrim(coalesce(payload->>'reason',''));
  new_methods text[];
  mode text:=payload->>'agreement'; method text:=payload->>'method'; cents integer:=(payload->>'cents')::integer;
  minutes integer:=coalesce((payload->>'minutes')::integer,0);
  occurrence timestamptz:=(payload->>'occurred_at')::timestamptz;
  supplemental boolean; message text;
begin
  r:=booking_engine.lock_request(wanted,actor);
  party:=trust_ops.participant(wanted,actor);
  if party is null or operation is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  select owner_id into studio_owner from public.businesses where id=r.business_id;
  recipient:=case when party='customer' then studio_owner else r.customer_id end;
  invoice:=booking_engine.individual_invoice(wanted);
  if invoice is null or (not (invoice->>'active')::boolean and command not in ('record-refund','confirm-payment','challenge-payment')) then
    raise exception 'This appointment does not have an active invoice.' using errcode='22023';
  end if;
  if exists(select from booking_engine.invoice_method_changes where id=operation and booking_id=wanted and created_by=actor)
    or exists(select from booking_engine.invoice_adjustments where id=operation and booking_id=wanted and created_by=actor)
    or exists(select from booking_engine.invoice_external_payments where id=operation and booking_id=wanted and created_by=actor) then return; end if;
  if command not in ('challenge-charge','challenge-payment') and booking_engine.invoice_open(wanted) then
    raise exception 'Close the open Stripe Checkout before changing the invoice.' using errcode='22023';
  end if;
  supplemental:=(invoice->>'outstanding')::integer=0;
  if command='propose-methods' and party='stylist' then
    select array_agg(distinct choice.value order by choice.value) into new_methods
      from jsonb_array_elements_text(payload->'methods') as choice(value);
    if new_methods is null or array_position(new_methods,null) is not null
      or not (new_methods <@ array['card','cash','cash_app','zelle','venmo','other'])
      or (invoice->'methods' <@ to_jsonb(new_methods) and invoice->'methods' @> to_jsonb(new_methods)) then
      raise exception 'Select at least one supported method and change the existing selection.' using errcode='22023';
    end if;
    if exists(select from booking_engine.invoice_method_changes where booking_id=wanted and state='proposed') then
      raise exception 'Withdraw the open proposal before sending a different one.' using errcode='22023';
    end if;
    insert into booking_engine.invoice_method_changes(id,booking_id,methods,created_by) values(operation,wanted,new_methods,actor)
      on conflict(id) do nothing;
    message:='Your stylist proposed a change to the accepted balance payment methods.';
  elsif (command in ('approve-methods','decline-methods') and party='customer')
    or (command='withdraw-methods' and party='stylist') then
    update booking_engine.invoice_method_changes set
      state=case command when 'approve-methods' then 'approved' when 'decline-methods' then 'declined' else 'withdrawn' end,
      responded_by=actor,responded_at=clock_timestamp() where id=target and booking_id=wanted and state='proposed';
    if not found then raise exception 'This proposal is no longer pending.' using errcode='22023'; end if;
  elsif command in ('add-charge','discount') and party='stylist' then
    if payload ? 'add_on' then
      select a.* into add_on from public.service_add_ons a join public.services s on s.id=r.service_id
        and s.business_id=a.business_id and (s.menu_details->'addonIds') ? a.id::text
        where a.id=(payload->>'add_on')::uuid and a.business_id=r.business_id;
      if add_on.id is null or command<>'add-charge' then raise exception 'This add-on is unavailable.' using errcode='22023'; end if;
      label:=add_on.name; cents:=add_on.price_cents; minutes:=add_on.duration_minutes;
    end if;
    if label='' or reason='' or cents is null or cents<=0 or (command='discount' and minutes<>0) then
      raise exception 'Enter an item, a reason and a positive amount.' using errcode='22023';
    end if;
    if command='discount' then
      if cents>(invoice->>'total')::integer-(case when invoice->>'late_state' in ('assessment','reviewed')
        then (invoice->>'late_fee')::integer else 0 end) then raise exception 'The discount exceeds the service subtotal.' using errcode='22023'; end if;
      mode:='professional_credit';
    elsif (label||' '||reason) ~* '(late[ -]?(fee|arrival|penalty)|no[ -]?show|forfeit|cancell?ation[ -]?(fee|penalty)|booking[ -]?fee|reschedul(e|ing)[ -]?fee|grace[ -]?period)' then
      raise exception 'Use the accepted appointment policy to assess policy charges.' using errcode='22023';
    elsif mode is null or mode not in ('verbal','digital') then
      raise exception 'Choose an agreement method.' using errcode='22023';
    elsif mode='verbal' and (occurrence is null or not isfinite(occurrence) or occurrence>clock_timestamp()
      or occurrence<(select first_confirmed_at from public.bookings where id=wanted)) then
      raise exception 'Enter when the agreement occurred, after confirmation and before now.' using errcode='22023';
    end if;
    insert into booking_engine.invoice_adjustments(id,booking_id,kind,description,reason,cents,duration_minutes,
      state,agreement,agreed_at,created_by,addon_id)
    values(operation,wanted,case when command='discount' then 'discount' else 'service' end,label,reason,cents,minutes,
      case mode when 'professional_credit' then 'applied' when 'verbal' then 'verbal' else 'proposed' end,
      mode,case when mode='verbal' then occurrence end,actor,add_on.id);
    message:=case mode when 'digital' then 'Your stylist proposed an invoice adjustment. Review the item in your appointment.'
      when 'verbal' then 'Your stylist reported a verbal agreement. Review the item in your appointment.'
      else 'Your stylist applied a service discount. Review the updated invoice.' end;
  elsif command in ('record-payment','record-refund') and party='stylist' then
    if cents is null or cents<=0 or occurrence is null or not isfinite(occurrence) or occurrence>clock_timestamp()
      or occurrence<(select first_confirmed_at from public.bookings where id=wanted) then
      raise exception 'Enter a positive amount and a valid payment date.' using errcode='22023';
    end if;
    if command='record-refund' then
      select * into payment from booking_engine.invoice_external_payments p where p.id=target and p.booking_id=wanted
        and p.reverses is null and p.state in ('reported','confirmed');
      if payment.id is null or cents>payment.cents-(select coalesce(sum(p.cents),0)
        from booking_engine.invoice_external_payments p where p.reverses=target and p.state<>'withdrawn') then
        raise exception 'The refund exceeds the original external payment.' using errcode='22023';
      end if;
      if occurrence<payment.occurred_at then raise exception 'Enter a refund date on or after the payment.' using errcode='22023'; end if;
      method:=payment.method;
    elsif method is null or method='card' or not ((invoice->'methods') ? method) then
      raise exception 'Select a reported payment method accepted for this appointment.' using errcode='22023';
    end if;
    insert into booking_engine.invoice_external_payments(id,booking_id,cents,method,note,occurred_at,created_by,reverses)
    values(operation,wanted,cents,method,coalesce(payload->>'note',''),occurrence,actor,
      case when command='record-refund' then target end);
    message:=case when command='record-refund' then 'Your stylist reported an external refund.'
      else 'Your stylist reported a payment outside Favored. Review the amount in your appointment.' end;
  elsif command='request-payment' and party='stylist' and (invoice->>'outstanding')::integer>0 then
    message:='Your stylist requested payment. Open your appointment to review the invoice and agreed payment methods.';
  elsif command in ('approve','decline','confirm-verbal','withdraw','waive','challenge-charge') then
    select * into item from booking_engine.invoice_adjustments a where a.id=target and a.booking_id=wanted;
    if not found then raise exception 'Adjustment unavailable.' using errcode='22023'; end if;
    if party='customer' and command in ('approve','decline') and item.state='proposed' then
      update booking_engine.invoice_adjustments set state=case when command='approve' then 'approved' else 'declined' end,
        responded_by=actor,responded_at=clock_timestamp(),agreed_at=case when command='approve' then clock_timestamp() end where id=target;
    elsif party='customer' and command='confirm-verbal' and item.state='verbal' then
      update booking_engine.invoice_adjustments set state='approved',responded_by=actor,responded_at=clock_timestamp() where id=target;
    elsif party='stylist' and command='withdraw' and item.state='proposed' then
      update booking_engine.invoice_adjustments set state='withdrawn',responded_by=actor,responded_at=clock_timestamp() where id=target;
    elsif party='stylist' and command='waive' and item.state in ('approved','verbal','disputed') then
      update booking_engine.invoice_adjustments set state='waived' where id=target;
    elsif party='customer' and command='challenge-charge' and item.state in ('verbal','approved') then
      message:='The customer challenged an invoice adjustment.';
    else raise exception 'This adjustment action is unavailable.' using errcode='22023'; end if;
  elsif command in ('confirm-payment','challenge-payment','withdraw-payment') then
    select * into payment from booking_engine.invoice_external_payments p where p.id=target and p.booking_id=wanted;
    if not found then raise exception 'Reported payment unavailable.' using errcode='22023'; end if;
    if party='customer' and command='confirm-payment' and payment.state='reported' then
      update booking_engine.invoice_external_payments set state='confirmed',responded_by=actor,responded_at=clock_timestamp() where id=target;
    elsif party='stylist' and command='withdraw-payment' and payment.state in ('reported','disputed')
      and not exists(select from booking_engine.invoice_external_payments where reverses=target and state<>'withdrawn') then
      update booking_engine.invoice_external_payments set state='withdrawn' where id=target;
    elsif party='customer' and command='challenge-payment' and payment.state in ('reported','confirmed') then
      message:='The customer challenged a reported external payment.';
    else raise exception 'This payment action is unavailable.' using errcode='22023'; end if;
  else
    raise exception 'This invoice action is unavailable.' using errcode='42501';
  end if;

  if command in ('challenge-charge','challenge-payment') then
    if reason='' or length(reason)>500 then raise exception 'Enter a reason of up to 500 characters.' using errcode='22023'; end if;
    perform trust_ops.money_lock(wanted);
    select * into prior_case from trust_ops.cases where booking_id=wanted and kind='dispute' and status<>'resolved';
    reason:=case when command='challenge-charge' then 'Invoice adjustment: '||item.description||' ('||item.cents||' cents). '
      else 'Reported external payment: '||payment.method||' ('||payment.cents||' cents). ' end||reason;
    if prior_case.id is null then
      linked_case:=trust_ops.write('report',jsonb_build_object('target',wanted,'operation',operation,'kind','dispute','body',reason));
    else
      linked_case:=prior_case.id;
      perform trust_ops.write('case_evidence',jsonb_build_object('target',linked_case,'operation',operation,'body',reason));
    end if;
    if command='challenge-charge' then
      update booking_engine.invoice_adjustments set state='disputed',case_id=linked_case where id=target;
    else
      update booking_engine.invoice_external_payments set state='disputed',case_id=linked_case where id=target;
    end if;
  end if;

  if command<>'request-payment' then
    perform booking_engine.invoice_record(wanted,case when supplemental then 'supplemental ' else '' end||command);
    perform booking_engine.finalize_v1_completion(wanted);
    perform platform_ops.refresh_welcome_reward(wanted);
  end if;
  perform platform_ops.enqueue_notification(recipient,'email','modification',
    case when command='request-payment' then 'invoice:request:'||wanted||':'||md5(invoice::text)
      else 'invoice:'||operation end,
    jsonb_build_object('booking_id',wanted,'purpose','appointment_invoice','professional',recipient=studio_owner,
      'message',coalesce(message,'The appointment invoice has been updated. Open your appointment to review it.')));
end $$;

-- Legacy balance attempts and deposits retain their provider routes. New direct
-- balance attempts require a reviewed revision and the customer as payer.
alter function stripe_sandbox.prepare_checkout(uuid,uuid,uuid,text,text) rename to prepare_checkout_before_invoice;
revoke execute on function stripe_sandbox.prepare_checkout_before_invoice(uuid,uuid,uuid,text,text) from beauty_sandbox_worker;

create function stripe_sandbox.prepare_checkout(actor uuid, wanted uuid, wanted_quote uuid, installment text, merchant text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if installment='balance' and merchant is not null and booking_engine.individual_invoice(wanted) is not null then
    raise exception 'Review the current invoice before opening Checkout.' using errcode='22023';
  end if;
  return stripe_sandbox.prepare_checkout_before_invoice(actor,wanted,wanted_quote,installment,merchant);
end $$;

create function stripe_sandbox.prepare_invoice_checkout(actor uuid, wanted uuid, wanted_quote uuid, merchant text, revision text)
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.booking_requests; s stripe_sandbox.snapshots; invoice jsonb; attempt stripe_sandbox.checkouts; created uuid;
begin
  r:=booking_engine.lock_request(wanted,actor);
  perform trust_ops.money_lock(wanted);
  if r.customer_id<>actor or r.status not in ('confirmed','in_progress','completed')
    or not exists(select from auth.users where id=actor and email_confirmed_at is not null and not is_anonymous)
    or exists(select from public.businesses where id=r.business_id and status='suspended')
    or not exists(select from stripe_sandbox.payment_routes route
      join stripe_sandbox.merchant_accounts m on m.business_id=route.business_id and m.account_id=route.merchant_account_id
      where route.booking_id=wanted and route.business_id=r.business_id
        and route.architecture='direct_v1' and m.account_id=merchant) then
    raise exception 'Card checkout is unavailable.' using errcode='42501';
  end if;
  invoice:=booking_engine.individual_invoice(wanted);
  if invoice is null or revision is distinct from md5(invoice::text) or invoice->>'quote_id'<>wanted_quote::text then
    raise exception 'The invoice has changed. Review the current itemized amount.' using errcode='22023';
  end if;
  if not (invoice->>'card_checkout_allowed')::boolean or not ((invoice->'methods') ? 'card') or (invoice->>'disputed')::boolean or (invoice->>'reconciliation')::boolean
    or (invoice->>'outstanding')::integer<50 then
    raise exception 'There is no eligible card balance.' using errcode='22023';
  end if;
  select * into s from stripe_sandbox.snapshots where booking_id=wanted and quote_id=wanted_quote;
  select * into attempt from stripe_sandbox.checkouts where snapshot_id=s.id and phase='balance'
    and status in ('creating','open','review');
  if attempt.id is not null then
    if attempt.invoice_revision is distinct from revision or attempt.status='review' or attempt.expires_at<=clock_timestamp() then
      raise exception 'The previous Checkout must close before opening a new one.' using errcode='22023';
    end if;
    return attempt.id;
  end if;
  if booking_engine.invoice_open(wanted) then
    raise exception 'The previous Checkout must close before opening a new one.' using errcode='22023';
  end if;
  insert into stripe_sandbox.checkouts(snapshot_id,phase,amount,expires_at,invoice_revision,invoice_details)
    values(s.id,'balance',(invoice->>'outstanding')::integer,clock_timestamp()+interval '61 minutes',revision,invoice)
    returning id into created;
  return created;
end $$;

alter function stripe_sandbox.apply_owned_capture(uuid,text,text,integer,text,text) rename to apply_owned_capture_before_invoice;
revoke execute on function stripe_sandbox.apply_owned_capture_before_invoice(uuid,text,text,integer,text,text) from beauty_sandbox_worker;

create function stripe_sandbox.apply_owned_capture(attempt uuid, payment_intent text, charge text, cents integer, captured_currency text, merchant text)
returns text language plpgsql security definer set search_path='' as $$
declare c stripe_sandbox.checkouts; s stripe_sandbox.snapshots; invoice jsonb; result text; saved stripe_sandbox.charges;
  r public.booking_requests;
begin
  select * into c from stripe_sandbox.checkouts where id=attempt;
  if c.invoice_revision is null then
    return stripe_sandbox.apply_owned_capture_before_invoice(attempt,payment_intent,charge,cents,captured_currency,merchant);
  end if;
  select * into s from stripe_sandbox.snapshots where id=c.snapshot_id;
  if not exists(select from stripe_sandbox.payment_routes where booking_id=s.booking_id and merchant_account_id=merchant
    and business_id=s.business_id and architecture='direct_v1') then return 'conflict'; end if;
  r:=booking_engine.lock_request(s.booking_id,s.customer_id);
  perform trust_ops.money_lock(s.booking_id);
  select * into c from stripe_sandbox.checkouts where id=attempt for update;
  select * into saved from stripe_sandbox.charges where id=charge;
  if saved.id is not null then
    return case when saved.checkout_id=attempt and saved.intent_id=payment_intent
      and saved.gross=cents and saved.currency=captured_currency then saved.disposition else 'conflict' end;
  end if;
  invoice:=booking_engine.individual_invoice(s.booking_id);
  if cents<>c.amount or captured_currency<>s.currency then result:='review';
  elsif c.status in ('creating','open') and c.invoice_revision=md5(invoice::text)
    and not (invoice->>'disputed')::boolean and not (invoice->>'reconciliation')::boolean
    and cents=(invoice->>'outstanding')::integer then result:='accepted';
  else result:='refund_due';
  end if;
  insert into stripe_sandbox.charges(id,intent_id,checkout_id,booking_id,phase,gross,currency,disposition,invoice_settlement)
    values(charge,payment_intent,attempt,s.booking_id,'balance',cents,captured_currency,result,true);
  update stripe_sandbox.checkouts set status=case result when 'accepted' then 'captured'
    when 'review' then 'review' else 'expired' end where id=attempt and status<>'captured';
  if result='refund_due' then
    insert into stripe_sandbox.jobs(operation,operation_key,input)
      values('refund','invoice-stale:'||charge,jsonb_build_object('charge',charge,'amount',cents,'reason','stale_invoice_checkout'))
      on conflict(operation_key) do nothing;
  end if;
  perform booking_engine.invoice_record(s.booking_id,case when result='accepted' then 'Stripe settlement' else 'Stripe reconciliation required' end);
  perform booking_engine.finalize_v1_completion(s.booking_id);
  return result;
end $$;

-- Backfilled legacy completion reports remain readable. New reports go through
-- the invoice, where partial payments and customer responses are auditable.
alter function public.favored_v1_completion(uuid,text,text) rename to favored_v1_completion_before_invoice;
revoke execute on function public.favored_v1_completion_before_invoice(uuid,text,text) from authenticated;
create function public.favored_v1_completion(wanted uuid, command text, method text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  if trust_ops.participant(wanted,actor) is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  if command='external-balance' and booking_engine.individual_invoice(wanted) is not null then
    raise exception 'Record external payments on the appointment invoice.' using errcode='22023';
  end if;
  return public.favored_v1_completion_before_invoice(wanted,command,method);
end $$;

alter function booking_engine.v1_paid_state(uuid) rename to v1_paid_state_before_invoice;
create function booking_engine.v1_paid_state(wanted uuid) returns text
language plpgsql stable set search_path='' as $$
declare invoice jsonb:=booking_engine.individual_invoice(wanted);
begin
  if invoice is null then return booking_engine.v1_paid_state_before_invoice(wanted); end if;
  if (invoice->>'disputed')::boolean or (invoice->>'reconciliation')::boolean
    or (invoice->>'overpayment')::integer>0 then return 'disputed'; end if;
  if (invoice->>'outstanding')::integer>0 then return 'outstanding'; end if;
  if (invoice->>'external_paid')::integer>0 then return 'external'; end if;
  return 'provider_verified';
end $$;

create function booking_engine.invoice_policy_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare recipient uuid; existing_case uuid; operation uuid:=gen_random_uuid();
begin
  if tg_op='UPDATE' and new.state=old.state then return new; end if;
  if booking_engine.individual_invoice(new.booking_id) is null then return new; end if;
  if new.state='disputed' then
    perform trust_ops.money_lock(new.booking_id);
    select id into existing_case from trust_ops.cases where booking_id=new.booking_id and kind='dispute' and status<>'resolved';
    if existing_case is null then
      existing_case:=trust_ops.write('report',jsonb_build_object('target',new.booking_id,'operation',operation,
        'kind','dispute','body',new.challenge));
      update trust_ops.cases set review_topic='late_fee' where id=existing_case;
    else
      perform trust_ops.write('case_evidence',jsonb_build_object('target',existing_case,'operation',operation,'body','Late fee: '||new.challenge));
    end if;
  end if;
  perform booking_engine.invoice_record(new.booking_id,'Late fee '||new.state);
  perform booking_engine.finalize_v1_completion(new.booking_id);
  perform platform_ops.refresh_welcome_reward(new.booking_id);
  if new.state in ('waived','reviewed') then
    select customer_id into recipient from public.booking_requests where id=new.booking_id;
    perform platform_ops.enqueue_notification(recipient,'email','modification','invoice:late:'||new.booking_id||':'||new.state,
      jsonb_build_object('booking_id',new.booking_id,'message','Your appointment late-fee status changed. Open your appointment to review the invoice.'));
  end if;
  return new;
end $$;
create trigger invoice_late_fee_changed after insert or update on booking_engine.v1_late_assessments
for each row execute function booking_engine.invoice_policy_changed();

revoke all on function public.favored_balance_methods(text,boolean),public.favored_save_balance_methods(text[]),
  public.favored_individual_invoice(uuid),public.favored_update_invoice(uuid,text,uuid,jsonb),
  public.favored_v1_completion(uuid,text,text),public.favored_v1_completion_before_invoice(uuid,text,text),
  booking_engine.freeze_balance_methods(),booking_engine.individual_invoice(uuid),booking_engine.invoice_open(uuid),
  booking_engine.invoice_record(uuid,text),booking_engine.v1_paid_state(uuid),booking_engine.invoice_policy_changed(),
  stripe_sandbox.prepare_checkout(uuid,uuid,uuid,text,text),stripe_sandbox.prepare_invoice_checkout(uuid,uuid,uuid,text,text),
  stripe_sandbox.apply_owned_capture(uuid,text,text,integer,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.favored_balance_methods(text,boolean) to anon,authenticated;
grant execute on function public.favored_save_balance_methods(text[]),public.favored_individual_invoice(uuid),
  public.favored_update_invoice(uuid,text,uuid,jsonb),public.favored_v1_completion(uuid,text,text) to authenticated;
grant execute on function stripe_sandbox.prepare_checkout(uuid,uuid,uuid,text,text),
  stripe_sandbox.prepare_invoice_checkout(uuid,uuid,uuid,text,text),
  stripe_sandbox.apply_owned_capture(uuid,text,text,integer,text,text) to beauty_sandbox_worker;

create function public.favored_booking_balance_methods(wanted uuid, wanted_quote uuid) returns text[]
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); methods text[];
begin
  if trust_ops.participant(wanted,actor) is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  select coalesce(s.balance_methods,b.balance_methods,array['card','cash']) into methods
    from public.booking_requests r left join public.booking_settings b on b.business_id=r.business_id
    left join stripe_sandbox.snapshots s on s.booking_id=r.id and s.quote_id=wanted_quote
    where r.id=wanted;
  return methods;
end $$;

create function stripe_sandbox.prepare_reviewed_deposit(actor uuid, wanted uuid, wanted_quote uuid, merchant text, methods text[])
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.booking_requests; checkout_id uuid; accepted_methods text[];
begin
  r:=booking_engine.lock_request(wanted,actor);
  checkout_id:=stripe_sandbox.prepare_checkout(actor,wanted,wanted_quote,'deposit',merchant);
  select s.balance_methods into accepted_methods from stripe_sandbox.snapshots s
    join stripe_sandbox.checkouts k on k.snapshot_id=s.id where k.id=checkout_id;
  if methods is null or not (methods @> accepted_methods and methods <@ accepted_methods) then
    raise exception 'The balance payment methods changed. Review the current terms before paying.' using errcode='22023';
  end if;
  return checkout_id;
end $$;

create function stripe_sandbox.invoice_checkout_obsolete(attempt uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((select c.invoice_revision is not null and c.invoice_revision is distinct from md5(i.invoice::text)
    from stripe_sandbox.checkouts c join stripe_sandbox.snapshots s on s.id=c.snapshot_id
    cross join lateral (select booking_engine.individual_invoice(s.booking_id) as invoice) i
    where c.id=attempt),false);
$$;

create function public.favored_invoice_totals(studio uuid default null, days integer default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  if studio is null then
    if not trust_ops.has_role(actor,'finance') then raise exception 'Finance access required.' using errcode='42501'; end if;
  elsif not exists(select from public.businesses where id=studio and owner_id=actor) then
    raise exception 'Professional access required.' using errcode='42501';
  end if;
  if days is not null and days not in (30,90,365) then raise exception 'Invalid reporting period.' using errcode='22023'; end if;
  return (
    with invoices as materialized (
      select booking_engine.individual_invoice(r.id) as data
      from stripe_sandbox.payment_routes route
      join public.booking_requests r on r.id=route.booking_id
      join public.bookings b on b.id=r.id
      where route.architecture='direct_v1' and (studio is null or route.business_id=studio)
        and (days is null or b.first_confirmed_at>=now()-make_interval(days=>days))
    )
    select jsonb_build_object('balance_electronic',coalesce(sum((data->>'electronic_paid')::integer),0),
      'external_reported',coalesce(sum((data->>'external_paid')::integer),0),
      'outstanding',coalesce(sum((data->>'outstanding')::integer),0),
      'disputed',coalesce(sum((data->>'disputed_cents')::integer),0),
      'pending',coalesce(sum((item->>'cents')::integer) filter(where item->>'state'='proposed'),0),
      'refunds',coalesce(sum((data->>'refunds')::integer),0))
    from invoices
    left join lateral (select jsonb_build_object('state','proposed','cents',sum((line->>'cents')::integer)) as item
      from jsonb_array_elements(data->'adjustments') line where line->>'state'='proposed') pending on true
  );
end $$;

create function public.favored_invoice_receipts(wanted uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor();
begin
  if trust_ops.participant(wanted,actor) is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  return (select coalesce(jsonb_object_agg(c.id,c.receipt_url),'{}')
    from stripe_sandbox.charges c where c.booking_id=wanted and c.receipt_url like 'https://pay.stripe.com/%'
      and c.disposition='accepted');
end $$;

revoke all on function public.favored_booking_balance_methods(uuid,uuid),public.favored_invoice_receipts(uuid),
  stripe_sandbox.prepare_reviewed_deposit(uuid,uuid,uuid,text,text[]),stripe_sandbox.invoice_checkout_obsolete(uuid),
  public.favored_invoice_totals(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.favored_booking_balance_methods(uuid,uuid),public.favored_invoice_receipts(uuid),
  public.favored_invoice_totals(uuid,integer) to authenticated;
grant execute on function stripe_sandbox.prepare_reviewed_deposit(uuid,uuid,uuid,text,text[]),
  stripe_sandbox.invoice_checkout_obsolete(uuid) to beauty_sandbox_worker;

create or replace function stripe_sandbox.direct_refund_authorized(wanted_job uuid, wanted_charge text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select from trust_ops.cases review join stripe_sandbox.jobs j on j.id=review.refund_job
    join stripe_sandbox.charges c on c.booking_id=review.booking_id and c.id=wanted_charge
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where j.id=wanted_job and j.operation='refund' and j.input->>'charge'=c.id and j.input->>'case'=review.id::text
      and j.input->>'reason'='human_case_refund' and review.kind in ('refund','dispute') and review.status='refund_queued'
      and review.outcome='refund_approved' and c.disposition='accepted' and r.architecture='direct_v1'
  ) or exists (
    select from stripe_sandbox.jobs j join stripe_sandbox.charges c on c.id=wanted_charge
    join stripe_sandbox.checkouts k on k.id=c.checkout_id
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where j.id=wanted_job and j.operation='refund' and j.operation_key='invoice-stale:'||c.id
      and j.input->>'charge'=c.id and j.input->>'reason'='stale_invoice_checkout'
      and (j.input->>'amount')::integer=c.gross and c.phase='balance' and c.invoice_settlement
      and c.disposition='refund_due' and k.invoice_revision is not null and r.architecture='direct_v1'
  );
$$;

-- Prepayments are refunded in full on cancellation or no-show. Only the original
-- deposit can fund a disclosed forfeiture.
CREATE OR REPLACE FUNCTION booking_engine.record_v1_cancellation(event_row public.booking_events)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare terms booking_engine.v1_terms; decision text; payment record; retained integer; actor_is_customer boolean; opened uuid; refund_due integer;
begin
  if event_row.kind not in ('cancelled','no_show') then return; end if;
  select t.* into terms from public.bookings b join booking_engine.v1_terms t on t.quote_id=b.active_quote_id
    where b.id=event_row.request_id;
  if terms.quote_id is null then return; end if;
  select customer_id=event_row.actor_id into actor_is_customer from public.booking_requests where id=event_row.request_id;
  decision:=case when event_row.kind='no_show' then 'confirmed_no_show'
    when not actor_is_customer then 'professional' when event_row.created_at<=terms.deadline then 'timely_customer' else 'late_customer' end;
  insert into booking_engine.v1_cancellations values(event_row.request_id,terms.quote_id,event_row.id,event_row.actor_id,event_row.created_at,decision)
    on conflict do nothing;
  if not found then return; end if;
  for payment in
    select c.id,s.customer_id as payer,r.merchant_account_id,k.phase,
      case when k.phase='deposit' then s.deposit else c.gross end as paid,
      case when k.phase='deposit' then s.protection else 0 end as fee
    from stripe_sandbox.charges c join stripe_sandbox.checkouts k on k.id=c.checkout_id
    join stripe_sandbox.snapshots s on s.id=k.snapshot_id
    join stripe_sandbox.payment_routes r on r.booking_id=c.booking_id
    where c.booking_id=event_row.request_id and (k.phase='deposit' or c.invoice_settlement) and c.disposition='accepted' and r.architecture='direct_v1'
    order by c.id for update of c
  loop
    retained:=case when payment.phase='deposit' and decision in ('late_customer','confirmed_no_show')
      then booking_engine.v1_forfeiture(terms.disclosed_forfeiture_cents,payment.paid,terms.principal_cents) else 0 end;
    insert into stripe_sandbox.v1_refund_obligations(booking_id,charge_id,payer_id,merchant_account_id,principal_paid,fee_paid,forfeited,principal_refund,fee_refund)
      values(event_row.request_id,payment.id,payment.payer,payment.merchant_account_id,payment.paid,payment.fee,retained,
        payment.paid-retained,case when decision in ('professional','timely_customer') then payment.fee else 0 end);
  end loop;
  select coalesce(sum(principal_refund+fee_refund),0) into refund_due from stripe_sandbox.v1_refund_obligations
    where booking_id=event_row.request_id;
  if refund_due>0 then
    insert into trust_ops.cases(id,booking_id,business_id,opened_by,kind)
      select gen_random_uuid(),r.id,r.business_id,event_row.actor_id,'refund' from public.booking_requests r where r.id=event_row.request_id
      on conflict do nothing returning id into opened;
    if opened is not null then
      insert into trust_ops.case_events(id,case_id,actor_id,actor_role,kind,body) values
        (gen_random_uuid(),opened,event_row.actor_id,'reporter','opened',
         'Review the V1 cancellation obligation of '||refund_due||' cents against the original merchant capture.');
    end if;
  end if;
  return;
end $function$;

create function booking_engine.invoice_provider_refund_history() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.external_refunded is distinct from old.external_refunded then
    perform booking_engine.invoice_record(new.booking_id,'Stripe refund reconciliation');
  end if;
  return new;
end $$;
create trigger invoice_provider_refund_history after update of external_refunded on stripe_sandbox.charges
for each row execute function booking_engine.invoice_provider_refund_history();

create function booking_engine.invoice_booking_history() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.kind in ('completed','cancelled','no_show') then
    perform booking_engine.invoice_record(new.request_id,
      case new.kind when 'completed' then 'Service performed' else 'Appointment closed' end);
  end if;
  return new;
end $$;
create trigger invoice_booking_history after insert on public.booking_events
for each row execute function booking_engine.invoice_booking_history();

create function platform_ops.invoice_outbox_control() returns trigger
language plpgsql security definer set search_path='' as $$
declare invoice jsonb:=new.invoice;
begin
  if (invoice->>'outstanding')::integer=0 or (invoice->>'disputed')::boolean then
    update platform_ops.notification_outbox set status='cancelled',updated_at=clock_timestamp()
      where payload->>'booking_id'=new.booking_id::text
        and dedupe_key like 'invoice:request:%' and status in ('queued','failed');
  end if;
  return new;
end $$;
create trigger invoice_outbox_control after insert on booking_engine.invoice_history
for each row execute function platform_ops.invoice_outbox_control();

create function platform_ops.invoice_notice_details() returns trigger
language plpgsql security definer set search_path='' as $$
declare invoice jsonb; booking uuid; kind text:=new.payload->>'kind';
begin
  if not (new.payload ? 'booking_id') or not (
    coalesce(kind in ('accepted','completed'),false) or coalesce(new.payload->>'phase'='deposit',false)
  ) then return new; end if;
  booking:=(new.payload->>'booking_id')::uuid;
  invoice:=booking_engine.individual_invoice(booking);
  if invoice is null then return new; end if;
  new.payload:=new.payload||jsonb_build_object('invoice_outstanding',invoice->'outstanding',
    'invoice_methods',invoice->'methods','invoice_professional',exists(select from public.booking_requests r
      join public.businesses b on b.id=r.business_id where r.id=booking and b.owner_id=new.recipient));
  return new;
end $$;
create trigger invoice_notice_details before insert on platform_ops.notification_outbox
for each row execute function platform_ops.invoice_notice_details();

revoke all on function booking_engine.invoice_provider_refund_history(),booking_engine.invoice_booking_history(),
  platform_ops.invoice_outbox_control(),platform_ops.invoice_notice_details() from public,anon,authenticated,service_role;

create function public.favored_review_invoice_line(wanted_case uuid, line_id uuid, decision text, explanation text, operation uuid)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); item trust_ops.cases; booking public.booking_requests; note text;
  professional uuid; recipient uuid;
begin
  select * into item from trust_ops.cases where id=wanted_case and kind='dispute';
  if item.id is null or not trust_ops.has_role(actor,'finance') or trust_ops.can_read_case(item,actor) then
    raise exception 'Independent finance access is required.' using errcode='42501';
  end if;
  select r.* into booking from public.booking_requests r where r.id=item.booking_id for update;
  if not found then raise exception 'Invoice is unavailable.' using errcode='22023'; end if;
  perform trust_ops.money_lock(booking.id);
  if decision not in ('keep','remove') or operation is null then
    raise exception 'Choose how to resolve this line.' using errcode='22023';
  end if;
  if exists(select from trust_ops.case_events e where e.id=operation and e.case_id=item.id and e.actor_id=actor) then return; end if;
  note:=trust_ops.check_text(explanation,500);
  update booking_engine.invoice_adjustments a set state=case when decision='remove' then 'waived'
    when a.agreement='verbal' and a.responded_at is null then 'verbal' else 'approved' end
    where a.booking_id=booking.id and a.id=line_id and a.case_id=item.id and a.state='disputed';
  if not found then
    update booking_engine.invoice_external_payments p set state=case when decision='remove' then 'withdrawn'
      when p.responded_at is null then 'reported' else 'confirmed' end
      where p.booking_id=booking.id and p.id=line_id and p.case_id=item.id and p.state='disputed'
        and (decision='keep' or not exists(select from booking_engine.invoice_external_payments refund
          where refund.reverses=p.id and refund.state<>'withdrawn'));
    if not found then raise exception 'This disputed line is unavailable.' using errcode='22023'; end if;
  end if;
  insert into trust_ops.case_events values(operation,item.id,actor,'finance','invoice_line_review',
    'Invoice line '||line_id||' · '||decision||' · '||note,clock_timestamp());
  perform trust_ops.notify_case(item,operation,actor);
  perform booking_engine.invoice_record(booking.id,'Finance invoice decision');
  perform booking_engine.finalize_v1_completion(booking.id);
  perform platform_ops.refresh_welcome_reward(booking.id);
  select owner_id into professional from public.businesses where id=booking.business_id;
  foreach recipient in array array[booking.customer_id,professional] loop
    perform platform_ops.enqueue_notification(recipient,'email','modification','invoice:review:'||operation||':'||recipient,
      jsonb_build_object('booking_id',booking.id,'purpose','appointment_invoice','professional',recipient=professional,
      'message','Favored Finance reviewed a disputed invoice item. Sign in to see the updated appointment invoice and support case.'));
  end loop;
end $$;
revoke all on function public.favored_review_invoice_line(uuid,uuid,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.favored_review_invoice_line(uuid,uuid,text,text,uuid) to authenticated;
