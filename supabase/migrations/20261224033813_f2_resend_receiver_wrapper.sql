-- Dedicated Supabase Edge receiver entry point. Only the service_role JWT may
-- call this wrapper; all provider signature validation remains in the Edge
-- Function before this database call.
create or replace function public.resend_webhook_ingest(
  provider_event text, event_kind text, details jsonb, occurred timestamptz default clock_timestamp()
)
returns uuid
language plpgsql security definer set search_path='' as $$
begin
  if current_setting('request.jwt.claim.role',true)<>'service_role' then
    raise exception 'Service role is required for the webhook receiver.' using errcode='42501';
  end if;
  return platform_ops.notification_apply_delivery('resend',provider_event,event_kind,details,occurred);
end $$;
revoke all on function public.resend_webhook_ingest(text,text,jsonb,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.resend_webhook_ingest(text,text,jsonb,timestamptz) to service_role;
