create table booking_engine.reschedule_invoice_amendments (
  quote_id uuid primary key references public.booking_quotes,
  previous_quote uuid not null references public.booking_quotes,
  adjustment_id uuid unique not null references booking_engine.invoice_adjustments
);
alter table booking_engine.reschedule_invoice_amendments enable row level security;
revoke all on booking_engine.reschedule_invoice_amendments from public,anon,authenticated,service_role;

create function booking_engine.reschedule_addon(item public.booking_requests, wanted_addon uuid)
returns public.service_add_ons language sql stable set search_path='' as $$
  select a from public.service_add_ons a
  join public.services s on s.id=item.service_id and s.business_id=a.business_id and (s.menu_details->'addonIds') ? a.id::text
  join public.bookings b on b.id=item.id join public.booking_quotes q on q.id=b.active_quote_id
  where a.id=wanted_addon and a.price_cents between 1 and 1000000 and not exists(
    select from jsonb_array_elements(q.selected_add_ons) selected where selected->>'id'=a.id::text
  ) and not exists(select from booking_engine.invoice_adjustments x where x.booking_id=item.id
    and x.addon_id=a.id and x.state in ('approved','verbal'));
$$;

create function public.favored_reschedule_amendment(wanted uuid, booking_quote uuid default null,
  operation uuid default null, starts timestamptz default null, addition uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); item public.booking_requests; active public.booking_quotes;
  studio public.businesses; change public.service_add_ons; new_quote uuid; next_version integer;
  span tstzrange; expires timestamptz; invoice jsonb; party text;
begin
  party:=trust_ops.participant(wanted,actor);
  if party is null then raise exception 'Appointment unavailable.' using errcode='42501'; end if;
  if starts is null and booking_quote is not null then
    return (select jsonb_build_object('name',a.description,'amount',a.cents,'id',a.id,'state',a.state,
      'original',(booking_engine.individual_invoice(wanted)->>'total')::integer)
      from booking_engine.reschedule_invoice_amendments p join booking_engine.invoice_adjustments a on a.id=p.adjustment_id
      where p.quote_id=booking_quote and a.booking_id=wanted);
  end if;
  if party<>'stylist' or operation is null or addition is null then
    raise exception 'Professional offer unavailable.' using errcode='42501';
  end if;
  item:=booking_engine.lock_request(wanted,actor);
  select p.quote_id into new_quote from booking_engine.reschedule_invoice_amendments p
    join booking_engine.invoice_adjustments a on a.id=p.adjustment_id
    join public.booking_quotes q on q.id=p.quote_id
    where p.adjustment_id=operation and a.booking_id=wanted and q.starts_at=starts and a.addon_id=addition;
  if found then return jsonb_build_object('quote',new_quote); end if;

  perform booking_engine.expire(item.business_id);
  select * into item from public.booking_requests where id=wanted;
  select q.* into active from public.bookings b join public.booking_quotes q on q.id=b.active_quote_id where b.id=wanted;
  select * into studio from public.businesses where id=item.business_id;
  change:=booking_engine.reschedule_addon(item,addition);
  invoice:=booking_engine.individual_invoice(wanted);
  if change.id is null or invoice is null or booking_engine.invoice_open(wanted)
    or active.duration_minutes+change.duration_minutes>1440 or item.pending_quote_id is not null
    or not booking_engine.reschedule_eligible(item,active.id,starts) then
    raise exception 'Choose an available add-on and time. Close any previous offer or open checkout first.' using errcode='22023';
  end if;
  span:=tstzrange(starts,starts+make_interval(mins=>active.duration_minutes+active.buffer_minutes+change.duration_minutes),'[)');
  if not booking_engine.open_ranges(studio.id,studio.timezone,lower(span),upper(span)) @> span
    or not booking_engine.fits(studio.id,span,wanted) then
    raise exception 'There is not enough time for that service and add-on.' using errcode='23P01';
  end if;
  select coalesce(max(version),0)+1 into next_version from public.booking_quotes where request_id=wanted;
  select least(starts,active.starts_at,clock_timestamp()+make_interval(mins=>coalesce(
    (select hold_minutes from public.booking_settings where business_id=studio.id),15))) into expires;
  insert into public.booking_quotes(request_id,operation_id,version,starts_at,timezone,duration_minutes,buffer_minutes,
    labor_cents,materials_cents,currency,cancellation_terms,share_address,expires_at)
  values(wanted,operation,next_version,starts,active.timezone,active.duration_minutes+change.duration_minutes,
    active.buffer_minutes,active.labor_cents,active.materials_cents,active.currency,active.cancellation_terms,active.share_address,expires)
  returning id into new_quote;
  insert into booking_engine.quote_addresses(quote_id,exact_address)
    select new_quote,exact_address from booking_engine.quote_addresses where quote_id=active.id;
  insert into public.booking_reservations(business_id,request_id,quote_id,occupied,status,expires_at)
    values(studio.id,wanted,new_quote,span,'held',expires);
  insert into booking_engine.invoice_adjustments(id,booking_id,kind,description,reason,cents,state,agreement,created_by,addon_id)
    values(operation,wanted,'service',change.name,'Add-on proposed with a replacement appointment time.',change.price_cents,
      'proposed','digital',actor,change.id);
  insert into booking_engine.reschedule_invoice_amendments values(new_quote,active.id,operation);
  update public.booking_requests set pending_quote_id=new_quote where id=wanted;
  perform booking_engine.invoice_record(wanted,'reschedule amendment proposed');
  perform booking_engine.event(wanted,actor,new_quote,'reschedule_offered','confirmed','confirmed',
    'Professional proposed an alternate time and an invoice amendment.');
  return jsonb_build_object('quote',new_quote);
end $$;

create function booking_engine.guard_amended_replacement() returns trigger
language plpgsql security definer set search_path='' as $$
declare span tstzrange; studio public.businesses;
begin
  if new.active_quote_id is not distinct from old.active_quote_id then return new; end if;
  if exists(select from booking_engine.reschedule_invoice_amendments p
    join booking_engine.invoice_adjustments a on a.id=p.adjustment_id
    where p.quote_id=new.active_quote_id and (a.state<>'approved' or p.previous_quote<>old.active_quote_id)) then
    raise exception 'Accept the price change before moving the appointment.' using errcode='42501';
  end if;
  select r.occupied,b.id,b.timezone into span,studio.id,studio.timezone from public.booking_reservations r
    join public.businesses b on b.id=r.business_id where r.quote_id=new.active_quote_id and r.status='confirmed';
  if span is not null and not booking_engine.open_ranges(studio.id,studio.timezone,lower(span),upper(span)) @> span then
    raise exception 'This replacement time is no longer available.' using errcode='23P01';
  end if;
  return new;
end $$;
create trigger guard_amended_replacement before update of active_quote_id on public.bookings
for each row execute function booking_engine.guard_amended_replacement();

create function booking_engine.decide_amended_replacement() returns trigger
language plpgsql security definer set search_path='' as $$
declare replacement uuid; pending uuid;
begin
  select p.quote_id into replacement from booking_engine.reschedule_invoice_amendments p where p.adjustment_id=new.id;
  if not found then return new; end if;
  if new.state='approved' then
    if booking_engine.quote_accept(new.booking_id,replacement) is null then
      raise exception 'This replacement time expired. The original appointment and invoice are unchanged.' using errcode='23P01';
    end if;
  elsif new.state in ('declined','withdrawn') then
    select pending_quote_id into pending from public.booking_requests where id=new.booking_id;
    if pending=replacement then
      update public.booking_reservations set status='released' where quote_id=replacement and status='held';
      update public.booking_requests set pending_quote_id=null where id=new.booking_id;
      perform booking_engine.event(new.booking_id,new.responded_by,replacement,'reschedule_rejected','confirmed','confirmed',
        'The original time and price were kept.');
    end if;
  end if;
  return new;
end $$;
create trigger decide_amended_replacement after update of state on booking_engine.invoice_adjustments
for each row when (old.state='proposed' and new.state is distinct from old.state)
execute function booking_engine.decide_amended_replacement();

create function booking_engine.close_expired_amendment() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.pending_quote_id is not null and old.pending_quote_id is distinct from new.pending_quote_id then
    update booking_engine.invoice_adjustments a set state='withdrawn',responded_at=clock_timestamp()
    from booking_engine.reschedule_invoice_amendments p
    where p.quote_id=old.pending_quote_id and p.adjustment_id=a.id and a.state='proposed';
  end if;
  return new;
end $$;
create trigger close_expired_amendment after update of pending_quote_id on public.booking_requests
for each row execute function booking_engine.close_expired_amendment();

create function public.favored_amended_slots(wanted uuid, local_day date, addon uuid)
returns table(starts_at timestamptz) language plpgsql security definer set search_path='' as $$
declare actor uuid:=trust_ops.actor(); item public.booking_requests; studio public.businesses;
  active public.booking_quotes; change public.service_add_ons;
begin
  if trust_ops.participant(wanted,actor) is distinct from 'stylist' then
    raise exception 'Appointment unavailable.' using errcode='42501';
  end if;
  select * into item from public.booking_requests where id=wanted;
  select * into studio from public.businesses where id=item.business_id;
  select q.* into active from public.bookings b join public.booking_quotes q on q.id=b.active_quote_id where b.id=wanted;
  change:=booking_engine.reschedule_addon(item,addon);
  if change.id is null then return; end if;
  return query select slot.starts_at from booking_engine.slots(studio,local_day,
    active.duration_minutes+change.duration_minutes,active.buffer_minutes,item.id) slot
    where booking_engine.reschedule_eligible(item,active.id,slot.starts_at);
end $$;

revoke all on function booking_engine.reschedule_addon(public.booking_requests,uuid),
  booking_engine.guard_amended_replacement(),booking_engine.decide_amended_replacement(),
  booking_engine.close_expired_amendment(),public.favored_amended_slots(uuid,date,uuid),
  public.favored_reschedule_amendment(uuid,uuid,uuid,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.favored_amended_slots(uuid,date,uuid),
  public.favored_reschedule_amendment(uuid,uuid,uuid,timestamptz,uuid) to authenticated;
notify pgrst, 'reload schema';
