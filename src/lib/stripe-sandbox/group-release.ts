import type Stripe from "stripe";
import type { Client } from "pg";
import { assertTestObject, type SandboxConfig } from "./config.ts";
import { one, refundRetry } from "./store.ts";
import { capturedGroupCheckout, refreshGroupCharge, syncGroupEvent } from "./group-sync.ts";
import { providerId } from "./provider-sync.ts";

type Portion = {guest_id:string|null;phase:string;cents:number};

export function allocateGroupProcessingFee(lines: Portion[], fee: number) {
  const gross=lines.reduce((sum,line)=>sum+line.cents,0);
  if (!Number.isSafeInteger(gross) || gross<=0 || !Number.isSafeInteger(fee) || fee<0 || fee>gross) throw new Error("Invalid group fee allocation.");
  const buckets=lines.map((line,index)=>({index,base:Math.floor(line.cents*fee/gross),remainder:(line.cents*fee)%gross}));
  let rest=fee-buckets.reduce((sum,line)=>sum+line.base,0);
  for (const bucket of [...buckets].sort((a,b)=>b.remainder-a.remainder || a.index-b.index)) {
    if (!rest) break;
    bucket.base++;
    rest--;
  }
  const result=buckets.sort((a,b)=>a.index-b.index).map(bucket=>bucket.base);
  if (result.reduce((sum,value)=>sum+value,0)!==fee) throw new Error("Group fee does not reconcile.");
  return result;
}

export async function expireGroupSessions(db:Client,stripe:Stripe) {
  const expired=await db.query<{id:string;session_id:string;merchant_account_id:string|null}>(`
    select k.id,k.session_id,q.merchant_account_id from group_pay.checkouts k join group_ops.quotes q on q.id=k.quote_id
    where k.state in ('creating','open') and k.expires_at<=now() and k.session_id is not null order by k.created_at limit 50`);
  for (const item of expired.rows) {
    try {
      const scope=item.merchant_account_id ? {stripeAccount:item.merchant_account_id} : undefined;
      const session=await stripe.checkout.sessions.retrieve(item.session_id,{},scope);
      assertTestObject(session);
      if (session.status==="open") await stripe.checkout.sessions.expire(session.id,{}, { ...scope,idempotencyKey:`e2-expire:${item.id}`});
      if (session.status==="open" || session.status==="expired") await db.query("update group_pay.checkouts set state='expired' where id=$1 and state in ('creating','open')",[item.id]);
    } catch { await db.query("update group_pay.checkouts set state='review' where id=$1 and state in ('creating','open')",[item.id]); }
  }
}

export async function refreshGroupFunds(db:Client,stripe:Stripe,config:SandboxConfig) {
  const sessions=await db.query<{id:string;session_id:string;merchant_account_id:string|null}>(`
    select k.id,k.session_id,q.merchant_account_id from group_pay.checkouts k join group_ops.quotes q on q.id=k.quote_id
    where k.state in ('creating','open') and k.session_id is not null order by k.created_at limit 100`);
  for (const item of sessions.rows) {
    try {
      const merchant=item.merchant_account_id??undefined;
      const session=await stripe.checkout.sessions.retrieve(item.session_id,{},merchant ? {stripeAccount:merchant} : undefined);
      assertTestObject(session);
      if (session.status==="complete" && session.payment_status==="paid" && session.payment_intent) {
        await capturedGroupCheckout(db,stripe,config,providerId(session.payment_intent)!,session.id,merchant);
      } else if (session.status==="expired") await db.query("update group_pay.checkouts set state='expired' where id=$1 and state in ('creating','open')",[item.id]);
    } catch { /* keep for signed event or next reconciliation tick */ }
  }
  const charges=await db.query<{id:string;merchant_account_id:string|null}>(`
    select c.id,q.merchant_account_id from group_pay.charges c join group_pay.checkouts k on k.id=c.checkout_id
    join group_ops.quotes q on q.id=k.quote_id where c.disposition='accepted'
      and (c.availability is distinct from 'available' or c.balance_transaction is null) order by c.recorded_at limit 100`);
  for (const item of charges.rows) {
    const merchant=item.merchant_account_id??undefined;
    try { await refreshGroupCharge(db,stripe,config,await stripe.charges.retrieve(item.id,{},merchant ? {stripeAccount:merchant} : undefined),merchant); }
    catch { /* retry next tick */ }
  }
  const transfers=await db.query<{id:string;provider_id:string}>(`select id,provider_id from group_pay.transfers
    where provider_id is not null and not connected_available and status='submitted' order by created_at limit 100`);
  for (const item of transfers.rows) {
    try { await syncGroupEvent(db,stripe,config,{id:item.id,kind:"transfer.updated",object_id:item.provider_id,account_id:config.platform,attempts:0}); }
    catch { /* retry next tick */ }
  }
}

export async function refundLateGroupCaptures(db:Client,stripe:Stripe,config:SandboxConfig,onlyEvent?:string) {
  await db.query(`insert into group_pay.refund_jobs(charge_id,cents,reason)
    select c.id,c.cents-c.refunded_cents,'expired_checkout' from group_pay.charges c
    join group_pay.checkouts k on k.id=c.checkout_id
    where c.disposition='refund_due' and c.cents>c.refunded_cents and ($1::uuid is null or k.event_id=$1)
    on conflict do nothing`,[onlyEvent??null]);
  const jobs=await db.query<{id:string;charge_id:string;guest_id:string|null;cents:number;started_at:Date|null;merchant_account_id:string|null;finance_review_id:string|null;allocation_fee_cents:number|null;fee_started_at:Date|null;direct_authorized:boolean}>(
    `select j.*,q.merchant_account_id,group_pay.direct_refund_approved(j.id) as direct_authorized from group_pay.refund_jobs j join group_pay.charges c on c.id=j.charge_id
      join group_pay.checkouts k on k.id=c.checkout_id join group_ops.quotes q on q.id=k.quote_id
      where (j.status='queued' or (j.status='submitted' and j.allocation_fee_cents>0 and j.fee_refund_id is null))
        and j.next_attempt_at<=clock_timestamp() and ($1::uuid is null or k.event_id=$1)
        and (j.finance_review_id is null or group_pay.direct_refund_approved(j.id))
      order by j.created_at limit 50`,[onlyEvent??null]);
  for (const job of jobs.rows) {
    if (job.merchant_account_id) {
      if (!job.direct_authorized) {
        await db.query("update group_pay.refund_jobs set status='review' where id=$1",[job.id]);
        continue;
      }
      try {
        await dispatchDirectGroupRefund(db,stripe,config,job,job.merchant_account_id);
      } catch (error) {
        const retry = refundRetry(error);
        await db.query(`update group_pay.refund_jobs set
          status=case when $2::integer is null then 'review' else status end,
          last_error=$3,next_attempt_at=now()+make_interval(secs=>coalesce($2,0))
          where id=$1 and status in ('queued','submitted')`,[job.id,retry.delaySeconds,retry.failure]);
      }
      continue;
    }
    const atRisk=await one<{blocked:boolean}>(db,`select exists(select from group_pay.transfers t
      where t.charge_id=$1 and t.provider_id is not null and ($2::uuid is null or t.guest_id=$2))
      or exists(select from group_pay.charges c where c.id=$1 and c.disputed_cents>0) as blocked`,[job.charge_id,job.guest_id]);
    if (atRisk?.blocked) {
      await db.query("update group_pay.refund_jobs set status='review' where id=$1",[job.id]);
      continue;
    }
    if (job.started_at && Date.now()-job.started_at.getTime()>20*60*60*1000) {
      await db.query("update group_pay.refund_jobs set status='review' where id=$1",[job.id]);
      continue;
    }
    await db.query("update group_pay.refund_jobs set started_at=coalesce(started_at,clock_timestamp()) where id=$1",[job.id]);
    try {
      const charge=await stripe.charges.retrieve(job.charge_id);
      assertTestObject(charge);
      if (charge.disputed || charge.amount_captured<job.cents ||
        (charge.amount_refunded+job.cents>charge.amount_captured && !job.started_at)) throw new Error();
      const refund=await stripe.refunds.create({charge:charge.id,amount:job.cents,reason:"requested_by_customer",
        metadata:{e2_refund:job.id}}, {idempotencyKey:`e2-refund:${job.id}`});
      await db.query("update group_pay.refund_jobs set provider_id=$2,status='submitted' where id=$1",[job.id,refund.id]);
      await syncGroupEvent(db,stripe,config,{id:job.id,kind:"refund.updated",object_id:refund.id,account_id:config.platform,attempts:0});
    } catch { await db.query("update group_pay.refund_jobs set status='review' where id=$1",[job.id]); }
  }
}

async function dispatchDirectGroupRefund(
  db:Client,stripe:Stripe,config:SandboxConfig,
  job:{id:string;charge_id:string;cents:number;started_at:Date|null;allocation_fee_cents:number|null;fee_started_at:Date|null},
  merchant:string,
) {
  if (merchant===config.platform) throw new Error("The group refund must use its original stylist merchant.");
  const scope={stripeAccount:merchant};
  const delay=()=>db.query("update group_pay.refund_jobs set next_attempt_at=now()+interval '30 minutes' where id=$1",[job.id]);
  const submitted=async(refund:Stripe.Refund)=>{
    if (providerId(refund.charge)!==job.charge_id || refund.amount!==job.cents || refund.currency!=="usd" ||
        refund.metadata?.e2_refund!==job.id) throw new Error("The Stripe refund differs from its approval.");
    await syncGroupEvent(db,stripe,config,{id:job.id,kind:"refund.updated",object_id:refund.id,account_id:merchant,attempts:0});
    if (!job.allocation_fee_cents) return clearGroupRefundError(db,job.id);
    if (refund.status==="succeeded") {
      await reverseGroupAllocationFee(db,stripe,job,merchant);
      return clearGroupRefundError(db,job.id);
    }
    if (refund.status==="failed" || refund.status==="canceled") throw new Error("The customer refund needs review.");
    await delay();
  };
  let reserved=0;
  for await (const refund of stripe.refunds.list({charge:job.charge_id,limit:100},scope)) {
    if (refund.metadata?.e2_refund===job.id) return submitted(refund);
    if (["failed","canceled"].includes(refund.status??"")) continue;
    if (job.allocation_fee_cents===null || !await one(db,`select 1 from group_pay.refund_jobs j
      where j.id::text=$1 and j.charge_id=$2 and j.cents=$3 and j.allocation_fee_cents is not null
        and (j.provider_id is null or j.provider_id=$4) and group_pay.direct_refund_approved(j.id)`,
      [refund.metadata?.e2_refund??"",job.charge_id,refund.amount,refund.id])) {
      throw new Error("A different refund already exists for this charge.");
    }
    reserved+=refund.amount;
  }
  if (job.started_at && Date.now()-+job.started_at>=20*60*60*1000) throw new Error("The original refund attempt needs review.");
  const charge=await stripe.charges.retrieve(job.charge_id,{},scope);
  assertTestObject(charge);
  if (charge.id!==job.charge_id || charge.currency!=="usd" || charge.disputed || !charge.paid || !charge.captured ||
      charge.amount_refunded>reserved || charge.amount_captured-reserved<job.cents) throw new Error("The original group capture needs review.");
  if (job.allocation_fee_cents) await loadGroupAllocationFee(db,stripe,job.charge_id,merchant,job.allocation_fee_cents);
  const balance=await stripe.balance.retrieve({},scope);
  assertTestObject(balance);
  if ((balance.available.find(row=>row.currency==="usd")?.source_types?.card??0)<job.cents) {
    throw Object.assign(new Error("Merchant card balance cannot fund this refund."), { type:"SandboxMerchantRefundUnfunded" });
  }
  await db.query("update group_pay.refund_jobs set started_at=coalesce(started_at,clock_timestamp()) where id=$1",[job.id]);
  const refund=await stripe.refunds.create({charge:charge.id,amount:job.cents,metadata:{e2_refund:job.id},
    reason:"requested_by_customer",refund_application_fee:job.allocation_fee_cents===null && job.cents===charge.amount_captured},
  {...scope,idempotencyKey:`favored-group-refund:${job.id}`});
  await submitted(refund);
}

async function clearGroupRefundError(db:Client,id:string) {
  await db.query("update group_pay.refund_jobs set last_error=null where id=$1 and status='submitted'",[id]);
}

async function loadGroupAllocationFee(db:Client,stripe:Stripe,chargeId:string,merchant:string,amount:number,requireCapacity=true) {
  const original=await one<{id:string;cents:number}>(db,`select id,cents from group_pay.application_fees
    where charge_id=$1 and owner_account_id=$2`,[chargeId,merchant]);
  if (!original) throw Object.assign(new Error("The original application fee is awaiting reconciliation."), { type:"SandboxRefundFeePending" });
  const fee=await stripe.applicationFees.retrieve(original.id);
  assertTestObject(fee);
  if (providerId(fee.account)!==merchant || providerId(fee.charge)!==chargeId || fee.amount!==original.cents ||
      fee.currency!=="usd" || (requireCapacity && fee.amount-fee.amount_refunded<amount)) {
    throw new Error("The original group application fee needs review.");
  }
  return fee;
}

async function reverseGroupAllocationFee(
  db:Client,stripe:Stripe,job:{id:string;charge_id:string;allocation_fee_cents:number|null;fee_started_at:Date|null},merchant:string,
) {
  const amount=job.allocation_fee_cents;
  if (!amount) return;
  const fee=await loadGroupAllocationFee(db,stripe,job.charge_id,merchant,amount,false);
  const record=async(refund:Stripe.FeeRefund)=>{
    if (refund.amount!==amount || refund.currency!=="usd" || providerId(refund.fee)!==fee.id ||
        refund.metadata?.favored_group_refund!==job.id) throw new Error("The application fee reversal differs from its approval.");
    await db.query(`update group_pay.refund_jobs set fee_refund_id=$2 where id=$1
      and (fee_refund_id is null or fee_refund_id=$2)`,[job.id,refund.id]);
  };
  for await (const refund of stripe.applicationFees.listRefunds(fee.id,{limit:100})) {
    if (refund.metadata?.favored_group_refund===job.id) return record(refund);
  }
  if (fee.amount-fee.amount_refunded<amount || (job.fee_started_at && Date.now()-+job.fee_started_at>=20*60*60*1000)) {
    throw new Error("The original application fee reversal needs review.");
  }
  await db.query("update group_pay.refund_jobs set fee_started_at=coalesce(fee_started_at,clock_timestamp()) where id=$1",[job.id]);
  const refund=await stripe.applicationFees.createRefund(fee.id,{amount,metadata:{favored_group_refund:job.id}},
    {idempotencyKey:`favored-group-fee-refund:${job.id}`});
  await record(refund);
}

export async function releaseCompletedGroupGuests(db:Client,stripe:Stripe,config:SandboxConfig) {
  const ready=await db.query<{id:string;checkout_id:string;cents:number;fee_cents:number;business_id:string;account_id:string;
    balance_transaction:string;guest_id:string;event_id:string;phase:string}>(`
    select c.id,c.checkout_id,c.cents,c.fee_cents,e.business_id,s.account_id,c.balance_transaction,a.guest_id,e.id as event_id,ck.phase
    from group_pay.charges c join group_pay.checkouts ck on ck.id=c.checkout_id
    join group_ops.quotes original on original.id=ck.quote_id and original.merchant_account_id is null
    join group_ops.events e on e.id=ck.event_id join stripe_sandbox.sellers s on s.business_id=e.business_id
    join group_pay.allocations a on a.charge_id=c.id and a.guest_id is not null
    join group_pay.completions done on done.event_id=e.id and done.guest_id=a.guest_id
    join group_pay.plans p on p.quote_id=e.accepted_quote
    join group_ops.quote_items current_item on current_item.quote_id=e.accepted_quote and current_item.guest_id=a.guest_id
    where c.disposition='accepted' and c.availability='available' and c.refunded_cents=0 and c.disputed_cents=0
      and p.state='confirmed' and s.active and s.paused_reason is null
      and not exists(select from group_pay.refund_jobs j where j.charge_id=c.id and j.guest_id=a.guest_id
        and j.status in ('queued','review'))
      and not exists(select from group_pay.transfers t where t.charge_id=c.id and t.guest_id=a.guest_id)
    group by c.id,ck.id,e.id,e.business_id,s.account_id,a.guest_id order by c.recorded_at,c.id,a.guest_id limit 100`);
  for (const row of ready.rows) {
    const lines=(await db.query<Portion>("select guest_id,phase,cents from group_pay.allocations where charge_id=$1 order by phase,guest_id nulls first",[row.id])).rows;
    const split=allocateGroupProcessingFee(lines,row.fee_cents);
    const service=lines.reduce((sum,line,i)=>sum+(line.guest_id===row.guest_id ? Math.max(line.cents-split[i],0):0),0);
    if (service<=0) continue;
    const assessment=await one<{cents:number}>(db,"select group_pay.assess_acquisition($1) as cents",[row.event_id]);
    const collected=await one<{cents:number}>(db,`select coalesce(sum(t.commission_cents),0)::integer as cents from group_pay.transfers t
      join group_pay.charges c on c.id=t.charge_id join group_pay.checkouts ck on ck.id=c.checkout_id where ck.event_id=$1`,[row.event_id]);
    const finalSettled=await one<{ready:boolean}>(db,`select exists(select from group_pay.charges c join group_pay.checkouts ck on ck.id=c.checkout_id
      where ck.event_id=$1 and ck.phase='balance' and c.availability='available' and c.disposition='accepted'
        and c.refunded_cents=0 and c.disputed_cents=0) as ready`,[row.event_id]);
    const commission=(row.phase==="balance" || finalSettled?.ready) ? Math.min(service,Math.max(0,(assessment?.cents??0)-(collected?.cents??0))) : 0;
    const net=service-commission;
    const transfer=await one<{id:string;provider_id:string|null;status:string;started_at:Date|null}>(db,`insert into group_pay.transfers(charge_id,guest_id,business_id,cents)
      values($1,$2,$3,$4) on conflict(charge_id,guest_id) do update set charge_id=excluded.charge_id returning id,provider_id,status,started_at`,
    [row.id,row.guest_id,row.business_id,net]);
    await db.query("update group_pay.transfers set commission_cents=$2 where id=$1 and provider_id is null",[transfer?.id,commission]);
    if (!transfer || transfer.provider_id || transfer.status!=="queued") continue;
    if (net===0) {
      await db.query("update group_pay.transfers set status='submitted' where id=$1",[transfer.id]);
      continue;
    }
    if (transfer.started_at && Date.now()-transfer.started_at.getTime()>20*60*60*1000) {
      await db.query("update group_pay.transfers set status='review' where id=$1",[transfer.id]);
      continue;
    }
    await db.query("update group_pay.transfers set started_at=coalesce(started_at,clock_timestamp()) where id=$1",[transfer.id]);
    try {
      const [charge,cash,account]=await Promise.all([
        stripe.charges.retrieve(row.id),stripe.balanceTransactions.retrieve(row.balance_transaction),stripe.accounts.retrieve(row.account_id),
      ]);
      assertTestObject(charge);
      if (cash.status!=="available" || providerId(cash.source)!==row.id || cash.net<net || charge.disputed || charge.amount_refunded ||
        account.capabilities?.transfers!=="active") throw new Error();
      const result=await stripe.transfers.create({amount:net,currency:"usd",destination:row.account_id,
        source_transaction:row.id,metadata:{e2_transfer:transfer.id}}, {idempotencyKey:`e2-transfer:${transfer.id}`});
      assertTestObject(result);
      await db.query("update group_pay.transfers set provider_id=$2,status='submitted' where id=$1",[transfer.id,result.id]);
      await syncGroupEvent(db,stripe,config,{id:transfer.id,kind:"transfer.created",object_id:result.id,account_id:config.platform,attempts:0});
    } catch { await db.query("update group_pay.transfers set status='review' where id=$1",[transfer.id]); }
  }
}
