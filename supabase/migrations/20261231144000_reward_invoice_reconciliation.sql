alter function booking_engine.individual_invoice(uuid) rename to individual_invoice_before_reward;
revoke all on function booking_engine.individual_invoice_before_reward(uuid) from public,anon,authenticated,service_role,beauty_sandbox_worker;
create function booking_engine.individual_invoice(wanted uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare invoice jsonb; d platform_ops.reward_settlements; refunded integer; deposited integer;
begin
 invoice:=booking_engine.individual_invoice_before_reward(wanted);
 if invoice is null then return null; end if;
 select s.* into d from platform_ops.reward_settlements s where booking_id=wanted and state<>'released' order by created_at desc limit 1;
 if d.id is null then return invoice; end if;
 select external_refunded into refunded from stripe_sandbox.charges where id=d.charge_id;
 invoice:=invoice||jsonb_build_object('booking_fee',0,'normal_booking_fee',299,'reward_settlement',d.state,'reward_customer_paid',d.customer_cents,
   'reward_supplement',d.supplement,'reward_application_fee',0,'reconciliation',
   (invoice->>'reconciliation')::boolean or d.state not in ('settled','reversed') or (refunded>0 and d.state<>'reversed'));
 if d.state='reversed' and refunded=d.customer_cents then
   deposited:=0;
   invoice:=invoice||jsonb_build_object('deposit_paid',deposited,'outstanding',greatest(0,(invoice->>'total')::integer
     -(invoice->>'electronic_paid')::integer-(invoice->>'external_paid')::integer));
 end if;
 return invoice;
end $$;
revoke all on function booking_engine.individual_invoice(uuid) from public,anon,authenticated,service_role;
grant execute on function booking_engine.individual_invoice(uuid) to beauty_sandbox_worker;
