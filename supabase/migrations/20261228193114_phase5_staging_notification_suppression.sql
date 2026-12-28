alter table platform_ops.notification_outbox
  drop constraint notification_outbox_status_check,
  add constraint notification_outbox_status_check
    check (status in ('queued','sending','sent','failed','opted_out','cancelled','suppressed'));

create function platform_ops.notification_suppress_staging(wanted uuid, claimed_attempt integer)
returns void
language sql security definer set search_path='' as $$
  update platform_ops.notification_outbox
     set status='suppressed',
         last_error='Recipient is outside the staging email allowlist.',
         updated_at=clock_timestamp()
   where id=wanted and status='sending' and attempts=claimed_attempt;
$$;

revoke all on function platform_ops.notification_suppress_staging(uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function platform_ops.notification_suppress_staging(uuid,integer) to beauty_notification_worker;
