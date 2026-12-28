create function booking_engine.enforce_reschedule_cutoff() returns trigger
language plpgsql security definer set search_path='' as $$
declare start_time timestamptz; notice_hours integer;
begin
  if tg_table_name='booking_quotes' then
    select b.starts_at,(a.policy->>'reschedule_hours')::integer into start_time,notice_hours
    from public.bookings b join booking_engine.policy_acceptances a on a.quote_id=b.active_quote_id
    where b.id=new.request_id;
  else
    if new.active_quote_id is not distinct from old.active_quote_id then return new; end if;
    start_time:=old.starts_at;
    select (policy->>'reschedule_hours')::integer into notice_hours
      from booking_engine.policy_acceptances where quote_id=old.active_quote_id;
  end if;
  if notice_hours is not null and clock_timestamp()>start_time-make_interval(hours=>notice_hours) then
    raise exception 'The accepted rescheduling cutoff has passed.' using errcode='22023';
  end if;
  return new;
end $$;

create trigger apply_reschedule_cutoff_on_offer before insert on public.booking_quotes
for each row execute function booking_engine.enforce_reschedule_cutoff();
create trigger apply_reschedule_cutoff_on_acceptance before update of active_quote_id on public.bookings
for each row execute function booking_engine.enforce_reschedule_cutoff();
revoke execute on function booking_engine.enforce_reschedule_cutoff() from public,anon,authenticated,service_role;
