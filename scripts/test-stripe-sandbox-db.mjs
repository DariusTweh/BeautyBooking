import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import Stripe from "stripe";
import { ensureCheckout, ensureRecoveryCheckout } from "../src/lib/stripe-sandbox/checkout.ts";
import { acceptInstant, eligibleLots, quoteInstant, standardPayout } from "../src/lib/stripe-sandbox/payouts.ts";
import { handleInbox } from "../src/lib/stripe-sandbox/provider-sync.ts";
import { one } from "../src/lib/stripe-sandbox/store.ts";
import { storeSandboxEvent, verifySandboxEvent } from "../src/lib/stripe-sandbox/webhook.ts";
import { dispatchSandboxJob, queueCheckoutExpiryAndRefunds, queueReversals, queueTransfers } from "../src/lib/stripe-sandbox/worker.ts";
import { enrollSandboxMerchant } from "../src/lib/stripe-sandbox/merchant-enrollment.ts";
import { connectLocalLedger } from "./payment-simulation-store.mjs";

function mockStripe(config) {
  const account = "acct_C2" + randomUUID().replaceAll("-", "");
  const records = { sessions: new Map(), intents: new Map(), charges: new Map(), cash: new Map(), disputes: new Map(),
    transfers: new Map(), refunds: new Map(), payouts: new Map(), reversals: [] };
  const once = new Map();
  const create = (options, run) => {
    assert.match(options.idempotencyKey, /^sandbox-(checkout|recovery|job):/);
    if (!once.has(options.idempotencyKey)) once.set(options.idempotencyKey, run());
    return once.get(options.idempotencyKey);
  };
  const get = (map, id) => {
    assert.ok(map.has(id), `Unexpected fixture object ${id}`);
    return map.get(id);
  };
  const put = (map, value) => {
    map.set(value.id, value);
    return value;
  };
  const now = () => Math.floor(Date.now() / 1000);
  const cash = (source, amount, fee, type, status = "available") => put(records.cash, {
    id: "txn_" + randomUUID().replaceAll("-", ""), source, amount, fee, net: amount - fee, type, status,
    available_on: now(), currency: "usd",
  });
  const capacity = { available: 0, instant: 0, net: 0, enabled: true, manual: true };
  const destination = "card_C2Test";
  const api = {
    checkout: { sessions: {
      create: async (p, o) => create(o, () => {
        assert.deepEqual(p.allowed_payment_method_types, ["card"]);
        assert.ok(p.expires_at >= now() + 30 * 60);
        if (config.direct) assert.equal(o.stripeAccount, config.direct.account);
        const id = "cs_test_" + randomUUID().replaceAll("-", "");
        return put(records.sessions, { id, status: "open", livemode: false, currency: "usd", metadata: p.metadata,
          client_reference_id: p.client_reference_id, application_fee_amount: p.payment_intent_data.application_fee_amount, url: "https://checkout.stripe.com/c/pay/" + id,
          amount_total: p.line_items.reduce((cents, item) => cents + item.price_data.unit_amount, 0) });
      }),
      retrieve: async (id, _, options) => {
        if (config.direct) assert.equal(options?.stripeAccount, config.direct.account);
        return get(records.sessions, id);
      },
      expire: async (id) => Object.assign(get(records.sessions, id), { status: "expired" }),
    } },
    paymentIntents: { retrieve: async (id, _, options) => {
      if (config.direct) assert.equal(options?.stripeAccount, config.direct.account);
      return get(records.intents, id);
    } },
    v2: { core: { accounts: { retrieve: async id => ({
      id, livemode: false, dashboard: "full", identity: { country: "US" },
      defaults: { currency: "usd", responsibilities: { losses_collector: "stripe", fees_collector: "stripe" } },
      configuration: { merchant: { applied: true, capabilities: { card_payments: { status: "active" }, stripe_balance: { payouts: { status: "active" } } } } },
    }) } } },
    charges: { retrieve: async (id, _, options) => {
      if (id.startsWith("py_")) assert.equal(options.stripeAccount, account);
      if (config.direct) assert.equal(options?.stripeAccount, config.direct.account);
      return get(records.charges, id);
    } },
    balanceTransactions: { retrieve: async (id) => get(records.cash, id) },
    refunds: {
      retrieve: async (id, _, options) => {
        if (config.direct) assert.equal(options?.stripeAccount, config.direct.account);
        return get(records.refunds, id);
      },
      list: async function* ({ charge }, options) {
        assert.equal(options.stripeAccount, config.direct.account);
        yield* [...records.refunds.values()].filter(refund => refund.charge === charge);
      },
      create: async (p, o) => create(o, () => {
        if (config.direct) assert.equal(o.stripeAccount, config.direct.account);
        const charge = get(records.charges, p.charge);
        assert.ok(charge.amount_refunded + p.amount <= charge.amount_captured);
        charge.amount_refunded += p.amount;
        const id = "re_" + randomUUID().replaceAll("-", "");
        return put(records.refunds, { ...p, id, currency: charge.currency, status: "succeeded",
          balance_transaction: cash(id, -p.amount, 0, "refund").id });
      }),
    },
    accounts: {
      retrieve: async (id) => id === null ? { id: config.platform } :
        { id, country: "US", default_currency: "usd", payouts_enabled: capacity.enabled },
      retrieveExternalAccount: async () => ({ available_payout_methods: ["standard", "instant"], last4: "4242" }),
    },
    balanceSettings: { retrieve: async () => ({ payments: { payouts: { schedule: { interval: capacity.manual ? "manual" : "daily" } } } }) },
    balance: { retrieve: async (_, options) => {
      if (options) assert.equal(options.stripeAccount, config.direct?.account ?? account);
      return { livemode: false, available: [{ currency: "usd", source_types: { card: capacity.available } }],
        instant_available: [{ currency: "usd", amount: capacity.instant, source_types: { card: capacity.instant },
          net_available: [{ destination, amount: capacity.net, source_types: { card: capacity.net } }] }] };
    } },
    transfers: {
      retrieve: async (id) => get(records.transfers, id),
      create: async (p, o) => create(o, () => {
        const source = get(records.charges, p.source_transaction);
        assert.equal(get(records.cash, source.balance_transaction).status, "available");
        assert.equal(p.destination, account);
        const id = "tr_" + randomUUID().replaceAll("-", "");
        const payment = "py_" + id;
        put(records.charges, { id: payment, livemode: false, balance_transaction: cash(payment, p.amount, 0, "payment").id });
        return put(records.transfers, { ...p, id, livemode: false, amount_reversed: 0, destination_payment: payment,
          balance_transaction: cash(id, -p.amount, 0, "transfer").id });
      }),
      createReversal: async (id, p, o) => create(o, () => {
        const transfer = get(records.transfers, id);
        assert.ok(transfer.amount_reversed + p.amount <= transfer.amount);
        transfer.amount_reversed += p.amount;
        const reversal = { id: "trr_" + id, transfer: id, amount: p.amount, metadata: p.metadata,
          balance_transaction: cash(id, p.amount, 0, "transfer_refund").id,
          destination_payment_refund: "pyr_" + id };
        put(records.refunds, { id: reversal.destination_payment_refund,
          balance_transaction: cash(reversal.destination_payment_refund, -p.amount, 0, "payment_refund").id });
        records.reversals.push(reversal);
        return reversal;
      }),
      listReversals: async function* (id) { yield* records.reversals.filter((item) => item.transfer === id); },
    },
    disputes: { retrieve: async (id, _, options) => {
      if (config.direct) assert.equal(options?.stripeAccount, config.direct.account);
      return get(records.disputes, id);
    } },
    payouts: {
      retrieve: async (id, _, o) => { assert.equal(o.stripeAccount, account); return get(records.payouts, id); },
      create: async (p, o) => create(o, () => {
        assert.equal(o.stripeAccount, account);
        const id = "po_" + randomUUID().replaceAll("-", "");
        return put(records.payouts, { ...p, id, livemode: false, status: "pending", arrival_date: now() + 86400,
          application_fee_amount: null, balance_transaction: cash(id, -p.amount, 0, "payout").id });
      }),
    },
  };
  function capture(url, status = "available", fee = 184) {
    const id = url.split("/").at(-1);
    const session = get(records.sessions, id);
    const pi = "pi_" + id;
    const amount = session.amount_total;
    const ch = "ch_" + id;
    Object.assign(session, { status: "complete", payment_status: "paid", payment_intent: pi });
    put(records.intents, { id: pi, status: "succeeded", livemode: false, currency: "usd",
      metadata: session.metadata, latest_charge: ch, amount_received: amount, application_fee_amount: session.application_fee_amount });
    return put(records.charges, { id: ch, livemode: false, currency: "usd", payment_intent: pi, amount_captured: amount,
      amount_refunded: 0, disputed: false, paid: true, captured: true, payment_method_details: { type: "card" },
      application_fee_amount: session.application_fee_amount, receipt_url: "https://pay.stripe.com/receipts/test_fixture",
      balance_transaction: cash(ch, amount, fee, "charge", status).id });
  }
  return { api, account, destination, records, cash, capacity, capture, now, put };
}

test("restricted worker reconciles signed Checkout, partial settlement, payouts, refunds, chargebacks and reversals", async (t) => {
  const raw = await connectLocalLedger();
  const platform = "acct_C2Platform" + randomUUID().replaceAll("-", "");
  const config = { platform, origin: "http://127.0.0.1:3000", instantCap: 5000, webhookSecret: "whsec_fixture" };
  const sdk = new Stripe("sk_test_fixture");
  const fake = mockStripe(config);
  // Roll back the whole fixture while exercising the adapter's normal transaction boundaries.
  const db = { query(sql, args) {
    const transaction = { begin: "savepoint c2_adapter", commit: "release savepoint c2_adapter",
      rollback: "rollback to savepoint c2_adapter; release savepoint c2_adapter" };
    return raw.query(transaction[sql] ?? sql, args);
  } };
  const owner = randomUUID();
  const customer = randomUUID();
  const finance = randomUUID();
  const slug = `stripe-fixture-${owner.slice(0, 8)}`;
  let business, service;
  const actor = async (user) => {
    await raw.query("reset role");
    await raw.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user })]);
    await raw.query("set local role authenticated");
  };
  const worker = () => raw.query("set local role beauty_sandbox_worker");
  const admin = () => raw.query("reset role");
  const deny = async (query, pattern) => {
    await raw.query("savepoint deliberately_denied");
    await assert.rejects(query(), pattern);
    await raw.query("rollback to savepoint deliberately_denied; release savepoint deliberately_denied");
  };
  async function booking(day, price = 20000) {
    const id = randomUUID();
    const { starts } = await one(db, `select ((now() at time zone 'UTC')::date + $1::integer + time '10:00') at time zone 'UTC' as starts`, [day]);
    await actor(customer);
    await db.query("select public.booking_request_create($1,$2,$3,$4,'',false)", [id, slug, service, starts]);
    await actor(owner);
    await db.query("select public.booking_quote_offer($1,$2,$3,60,$4,0,false)", [id, randomUUID(), starts, price]);
    const { pending_quote_id: quote } = await one(db, "select pending_quote_id from public.booking_requests where id=$1", [id]);
    assert.ok(quote);
    await worker();
    return { id, quote };
  }
  async function event(kind, object, account, connect = false) {
    const id = "evt_" + randomUUID().replaceAll("-", "");
    const body = JSON.stringify({ id, type: kind, data: { object: { id: object } }, account, created: fake.now(), livemode: false });
    const header = sdk.webhooks.generateTestHeaderString({ payload: body, secret: connect ? config.connectWebhookSecret : config.webhookSecret });
    const parsed = verifySandboxEvent(sdk, Buffer.from(body), header, config, connect);
    await storeSandboxEvent(db, parsed, platform, connect);
    await storeSandboxEvent(db, parsed, platform, connect);
    const row = await one(db, "select * from stripe_sandbox.inbox where id=$1", [id]);
    await handleInbox(db, fake.api, config, row);
    await handleInbox(db, fake.api, config, row);
    await db.query("update stripe_sandbox.inbox set processed_at=now() where id=$1", [id]);
    return row;
  }
  const checkout = (item, phase = "deposit", revision) => ensureCheckout(db, fake.api, config, customer, item.id, item.quote, phase, revision);
  const status = async (id) => (await one(db, "select status from stripe_sandbox.booking_status where id=$1", [id])).status;
  let paid, deposit, payoutJob;
  try {
    await raw.query("begin");
    await raw.query("grant beauty_sandbox_worker to current_user");
    await db.query(`insert into auth.users (id,aud,role,email,email_confirmed_at)
      select u,'authenticated','authenticated',u::text||'@stripe-fixture.example.test',now() from unnest($1::uuid[]) u`, [[owner, customer, finance]]);
    await db.query("insert into trust_ops.staff values ($1,'finance')", [finance]);
    business = (await one(db, `insert into public.businesses (owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
      values($1,$2,'Stripe Fixture','Test Stylist','Des Moines','IA','UTC','public','published') returning id`, [owner, slug])).id;
    service = (await one(db, `insert into public.services (business_id,name,duration_minutes,labor_cents,materials_cents)
      values($1,'Braids',60,20000,0) returning id`, [business])).id;
    await db.query(`insert into public.availability_rules(business_id,weekday,opens,closes)
      select $1,weekday,0,1440 from generate_series(0,6) weekday`, [business]);
    await db.query("insert into stripe_sandbox.sellers(business_id,account_id,standard_after) values($1,$2,now()+interval '1 day')",
      [business, fake.account]);

    await t.test("published policies inherit service overrides and freeze on accepted quotes", async () => {
      await raw.query("savepoint policy_scenario");
      try {
        await actor(owner);
        const save=(scope,terms,revision,publish)=>one(db,
          "select public.save_stylist_policy($1,$2,$3,$4) as version",[scope,terms,revision,publish]);
        await save(null,{preparation:"Use unscented products.",cancellation_hours:48,rebook_days:30,enabled:true},0,false);
        assert.equal((await one(db,"select public.published_stylist_policy($1,$2) as data",[slug,service])).data,null);
        const published=(await save(null,{},1,true)).version;
        await save(service,{cancellation_hours:24,reschedule_hours:168,blow_dried:true},0,false);
        const override=(await save(service,{},1,true)).version;
        await actor(finance);
        await deny(()=>save(service,{},0,false),{code:"42501"});
        const appointment=await booking(3,5000);
        const url=await checkout(appointment);
        const deposit=fake.capture(url,"available",400);
        await event("payment_intent.succeeded",deposit.payment_intent);
        await actor(owner);
        const [before]=(await one(db,"select public.booking_policy_evidence($1) as data",[appointment.id])).data;
        assert.equal(before.authority,"customer");
        assert.ok(before.startsAt);
        assert.ok(before.serviceCents>=5000);
        assert.equal(before.policy.business_policy_version,published);
        assert.equal(before.policy.service_policy_version,override);
        assert.equal(before.policy.cancellation_hours,24);
        assert.equal(before.policy.preparation,"Use unscented products.");
        const alternate=(await one(db,"select (now() at time zone 'UTC')::date + 4 + time '10:00' as starts",[])).starts;
        await deny(()=>db.query("select public.booking_quote_offer($1,$2,$3,60,5000,0,false)",
          [appointment.id,randomUUID(),alternate]),{code:"22023",message:/accepted rescheduling cutoff/});
        assert.equal((await one(db,"select active_quote_id from public.bookings where id=$1",[appointment.id])).active_quote_id,before.quote);
        await actor(customer);
        assert.equal((await one(db,"select public.read_booking_evidence($1) as data",[appointment.id])).data,null);
        await actor(finance);
        assert.equal((await one(db,"select public.read_booking_evidence($1) as data",[appointment.id])).data,null);
        assert.deepEqual((await one(db,"select public.booking_policy_evidence($1) as data",[appointment.id])).data,[]);
        await admin();
        await db.query("insert into trust_ops.cases(id,booking_id,business_id,opened_by,kind) values($1,$2,$3,$4,'dispute')",
          [randomUUID(),appointment.id,business,customer]);
        await actor(finance);
        const evidence=(await one(db,"select public.read_booking_evidence($1) as data",[appointment.id])).data;
        assert.deepEqual((await one(db,"select public.booking_policy_evidence($1) as data",[appointment.id])).data,[before]);
        assert.equal(evidence.payments[0].gross,5299);
        assert.ok(evidence.schedule.some(row=>row.kind==="accepted"));
        assert.ok(evidence.notifications.some(row=>row.kind==="cancellation"));
        await actor(owner);
        await save(null,{preparation:"New instruction"},0,false);
        await save(null,{},1,true);
        const [after]=(await one(db,"select public.booking_policy_evidence($1) as data",[appointment.id])).data;
        assert.deepEqual(after,before);
        await admin();
        assert.equal((await one(db,`select count(*)::int n from platform_ops.notification_outbox where payload->>'booking_id'=$1 and payload->>'reminder_kind'='cancellation'`,[appointment.id])).n,1);
        await actor(customer);
        await db.query("select public.set_visit_followups(true)");
        await admin();
        await db.query("update public.booking_requests set status='completed' where id=$1",[appointment.id]);
        await db.query("select booking_engine.event($1,$2,$3,'completed','confirmed','completed')",[appointment.id,owner,appointment.quote]);
        const notices=async()=> (await db.query(`select payload->>'reminder_kind' kind,status from platform_ops.notification_outbox
          where payload->>'booking_id'=$1 and payload->>'reminder_kind' in ('review','rebooking') order by kind`,[appointment.id])).rows;
        assert.deepEqual(await notices(),[{kind:"rebooking",status:"queued"},{kind:"review",status:"queued"}]);
        await actor(customer);
        await db.query("select public.set_favorite_stylist($1,true)",[slug]);
        await db.query("select public.set_favorite_stylist($1,true)",[slug]);
        assert.equal((await db.query("select * from public.customer_favorite_stylists()")).rowCount,1);
        assert.ok((await db.query("select * from public.customer_rebook_options()")).rows.some(row=>row.booking===appointment.id && row.service===service));
        await actor(owner);
        assert.equal((await db.query("select * from public.customer_favorite_stylists()")).rowCount,0);
        assert.equal((await db.query("select * from public.customer_rebook_options()")).rowCount,0);
        await admin();
        await db.query("update public.services set active=false where id=$1",[service]);
        await actor(customer);
        assert.ok(!(await db.query("select * from public.customer_rebook_options()")).rows.some(row=>row.booking===appointment.id));
        await db.query("select public.set_visit_followups(false)");
        await admin();
        assert.deepEqual(await notices(),[{kind:"rebooking",status:"cancelled"},{kind:"review",status:"cancelled"}]);
      } finally {
        await raw.query("rollback to savepoint policy_scenario; release savepoint policy_scenario");
      }
    });
    await t.test("checkout uses the verified customer and confirms once from a signed capture", async () => {
      paid = await booking(2);
      await admin();
      await db.query("update public.booking_requests set created_at=(select commission_cutoff-interval '1 day' from stripe_sandbox.launch_policy) where id=$1", [paid.id]);
      await worker();
      await deny(() => ensureCheckout(db, fake.api, config, owner, paid.id, paid.quote, "deposit"), { code: "42501" });
      const url = await checkout(paid);
      assert.equal(await checkout(paid), url);
      await actor(customer);
      await deny(() => db.query("select * from stripe_sandbox.charges"), { code: "42501" });
      await deny(() => db.query("select public.booking_quote_accept($1,$2)", [paid.id, paid.quote]), { code: "42501" });
      await worker();
      deposit = fake.capture(url);
      await event("checkout.session.completed", url.split("/").at(-1));
      assert.equal(await status(paid.id), "confirmed");
      assert.deepEqual(await one(db, "select gross,disposition from stripe_sandbox.charges where id=$1", [deposit.id]),
        { gross: 5299, disposition: "accepted" });
      assert.deepEqual(await one(db, "select gross,fee,net from stripe_sandbox.cash where transaction_id=$1", [deposit.balance_transaction]),
        { gross: "5299", fee: "184", net: "5115" });
    });

    await t.test("recovery collects one deposit against the confirmed quote without changing the appointment", async () => {
      // Model an appointment confirmed before this seller could collect online payments.
      await admin();
      await db.query("update stripe_sandbox.sellers set active=false where business_id=$1", [business]);
      const item = await booking(5);
      await actor(customer);
      await db.query("select public.booking_quote_accept($1,$2)", [item.id, item.quote]);
      await admin();
      await db.query("update stripe_sandbox.sellers set active=true where business_id=$1", [business]);
      const appointment = () => one(db, "select active_quote_id,starts_at,ends_at from public.bookings where id=$1", [item.id]);
      const before = await appointment();
      assert.equal(before.active_quote_id, item.quote);
      await worker();
      const recover = (user = customer, quote = item.quote) => ensureRecoveryCheckout(db, fake.api, config, user, item.id, quote);
      await deny(() => recover(owner), { code: "42501" });
      await deny(() => recover(customer, randomUUID()), { code: "42501" });
      const abandoned = await one(db, "select stripe_sandbox.recover_confirmed_checkout($1,$2,$3) as id", [customer, item.id, item.quote]);
      await admin();
      await db.query("update stripe_sandbox.checkouts set expires_at=now()-interval '1 second' where id=$1", [abandoned.id]);
      await worker();
      const url = await recover();
      assert.equal(await recover(), url);
      assert.equal((await one(db, "select status from stripe_sandbox.checkouts where id=$1", [abandoned.id])).status, "expired");
      const charge = fake.capture(url);
      await event("checkout.session.completed", url.split("/").at(-1));
      assert.equal(await status(item.id), "confirmed");
      assert.deepEqual(await one(db, "select gross,disposition from stripe_sandbox.charges where id=$1", [charge.id]),
        { gross: 5299, disposition: "accepted" });
      await deny(() => recover(), { code: "42501" });
      await actor(customer);
      assert.deepEqual(await appointment(), before);
      await worker();
    });

    await t.test("a captured expired hold is refunded once and remains unconfirmed", async () => {
      const late = await booking(3);
      const url = await checkout(late);
      await admin();
      await db.query(`update stripe_sandbox.checkouts set expires_at=now()-interval '1 second'
        where snapshot_id=(select id from stripe_sandbox.snapshots where booking_id=$1)`, [late.id]);
      await worker();
      const charge = fake.capture(url);
      await event("payment_intent.succeeded", charge.payment_intent);
      const job = await one(db, "select * from stripe_sandbox.jobs where operation_key=$1", ["refund:" + charge.id]);
      assert.equal(job.input.amount, 5299);
      assert.equal(await status(late.id), "awaiting_confirmation");
      const refund = await dispatchSandboxJob(db, fake.api, config, job);
      assert.equal(await dispatchSandboxJob(db, fake.api, config, { ...job, started_at: new Date() }), refund);
      await db.query("update stripe_sandbox.jobs set status='submitted' where id=$1", [job.id]);
      assert.deepEqual(await one(db, "select amount,status from stripe_sandbox.refunds where id=$1", [refund]),
        { amount: 5299, status: "succeeded" });
      await admin();
      assert.equal((await one(db, "select count(*)::int count from public.bookings where id=$1", [late.id])).count, 0);
      await worker();
    });

    await t.test("a professional cancellation queues one full test refund and no transfer", async () => {
      const cancelled = await booking(4);
      const charge = fake.capture(await checkout(cancelled));
      await event("payment_intent.succeeded", charge.payment_intent);
      await actor(owner);
      await db.query("select public.booking_transition($1,'cancel','Fixture cancellation',null)", [cancelled.id]);
      await worker();
      assert.equal(await status(cancelled.id), "cancelled_professional");
      await queueCheckoutExpiryAndRefunds(db, cancelled.id);
      await queueCheckoutExpiryAndRefunds(db, cancelled.id);
      const job = await one(db, "select * from stripe_sandbox.jobs where operation_key=$1", ["refund:" + charge.id]);
      assert.deepEqual([job.input.amount, job.input.reason], [5299, "sandbox_booking_cancelled"]);
      await dispatchSandboxJob(db, fake.api, config, job);
      await queueTransfers(db, cancelled.id);
      assert.equal(await one(db, "select 1 from stripe_sandbox.transfers where charge_id=$1", [charge.id]), undefined);
    });

    await t.test("only the settled deposit is transferred and a standard payout uses only its available cents", async () => {
      await admin();
      await db.query("update public.bookings set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1", [paid.id]);
      await db.query("insert into stripe_sandbox.evidence(booking_id,introduction_reference) values($1,'test-introduction')", [paid.id]);
      await db.query("update stripe_sandbox.snapshots set commission_policy='earliest_settled' where booking_id=$1", [paid.id]);
      await actor(owner);
      await db.query("select public.booking_transition($1,'start','',null)", [paid.id]);
      await db.query("select public.booking_transition($1,'complete','',null)", [paid.id]);
      await worker();
      const balance = fake.capture(await checkout(paid, "balance"), "pending", 465);
      await event("payment_intent.succeeded", balance.payment_intent);
      await queueTransfers(db, paid.id);
      await queueTransfers(db, paid.id);
      assert.equal(await one(db, "select 1 from stripe_sandbox.transfers where charge_id=$1", [balance.id]), undefined);
      const release = await one(db, "select * from stripe_sandbox.transfers where charge_id=$1", [deposit.id]);
      assert.deepEqual([release.amount, release.commission, release.service_processing], [1826, 3000, 174]);
      const job = await one(db, "select * from stripe_sandbox.jobs where id=$1", [release.job_id]);
      const transfer = await dispatchSandboxJob(db, fake.api, config, job);
      assert.equal(await dispatchSandboxJob(db, fake.api, config, job), transfer);
      await db.query("update stripe_sandbox.jobs set status='submitted' where id=$1", [job.id]);
      assert.equal((await eligibleLots(db, business))[0].available, 1826);
      fake.capacity.available = 600;
      assert.equal(await standardPayout(db, fake.api, business), undefined);
      await admin();
      await db.query("update stripe_sandbox.sellers set standard_after=now() where business_id=$1", [business]);
      await worker();
      fake.capacity.enabled = false;
      await assert.rejects(standardPayout(db, fake.api, business), /eligible for USD/);
      fake.capacity.enabled = true;
      payoutJob = await standardPayout(db, fake.api, business);
      const payout = await one(db, "select * from stripe_sandbox.jobs where id=$1", [payoutJob]);
      const provider = await dispatchSandboxJob(db, fake.api, config, payout);
      assert.equal(await dispatchSandboxJob(db, fake.api, config, payout), provider);
      await db.query("update stripe_sandbox.jobs set status='submitted' where id=$1", [payoutJob]);
      const sent = fake.records.payouts.get(provider);
      assert.equal(sent.amount, 600);
      assert.equal((await eligibleLots(db, business))[0].available, 1226);
      Object.assign(sent, { status: "failed", failure_balance_transaction: fake.cash(provider, 600, 0, "payout_failure").id });
      await event("payout.failed", provider, fake.account);
      assert.equal((await one(db, "select status from stripe_sandbox.payouts where job_id=$1", [payoutJob])).status, "failed");
      assert.equal((await eligibleLots(db, business))[0].available, 1826);
      await assert.rejects(standardPayout(db, fake.api, business), /unavailable/);
    });

    await t.test("instant caps and fee rechecks prevent stale or duplicate consent", async () => {
      await admin();
      await db.query(`update stripe_sandbox.sellers set paused_reason=null,instant_after=now(),instant_destination=$2,instant_cost_bps=100
        where business_id=$1`, [business, fake.destination]);
      await worker();
      Object.assign(fake.capacity, { instant: 1826, net: 1808, available: 0 });
      const { used } = await one(db, `select coalesce(sum(gross),0)::integer as used from stripe_sandbox.payouts
        where method='instant' and status not in ('failed','canceled')
        and (created_at at time zone 'America/Chicago')::date=(now() at time zone 'America/Chicago')::date`);
      const testConfig = { ...config, instantCap: config.instantCap + used };
      await assert.rejects(quoteInstant(db, fake.api, { ...config, instantCap: 1800 + used }, business), /capacity/);
      const estimate = await quoteInstant(db, fake.api, testConfig, business);
      assert.deepEqual([estimate.gross, estimate.fee, estimate.net], [1826, 18, 1808]);
      fake.capacity.net--;
      await assert.rejects(acceptInstant(db, fake.api, testConfig, business, estimate.id), /capacity/);
      fake.capacity.net++;
      const job = await acceptInstant(db, fake.api, testConfig, business, estimate.id);
      assert.equal(await acceptInstant(db, fake.api, testConfig, business, estimate.id), job);
      assert.deepEqual(await eligibleLots(db, business), []);
      await db.query("update stripe_sandbox.payouts set status='canceled' where job_id=$1", [job]);
      await db.query("update stripe_sandbox.jobs set status='review' where id=$1", [job]);
    });

    await t.test("a lost dispute freezes lots and matches both sides of an original transfer reversal", async () => {
      deposit.disputed = true;
      const dispute = fake.put(fake.records.disputes, { id: "dp_" + deposit.id, livemode: false, charge: deposit.id,
        amount: 5299, status: "lost", reason: "fraudulent",
        balance_transactions: [fake.cash(deposit.id, -5299, 1500, "adjustment")] });
      await event("charge.dispute.closed", dispute.id);
      assert.deepEqual(await eligibleLots(db, business), []);
      await queueReversals(db, paid.id);
      const job = await one(db, "select * from stripe_sandbox.jobs where operation='reversal' and input->>'charge'=$1", [deposit.id]);
      const reversal = await dispatchSandboxJob(db, fake.api, config, job);
      assert.equal(await dispatchSandboxJob(db, fake.api, config, { ...job, started_at: new Date() }), reversal);
      assert.equal((await one(db, "select reversed from stripe_sandbox.transfers where charge_id=$1", [deposit.id])).reversed, 1826);
      assert.equal(fake.records.reversals.length, 1);
      assert.deepEqual(await one(db, "select gross,fee,net from stripe_sandbox.cash where transaction_id=$1",
        [dispute.balance_transactions[0].id]), { gross: "-5299", fee: "1500", net: "-6799" });
      assert.deepEqual(await one(db, `select count(*)::int as groups from (
        select account_id,transaction_id from stripe_sandbox.journal where account_id in ($1,$2)
        group by account_id,transaction_id having sum(cents)<>0) bad`, [config.platform, fake.account]), { groups: 0 });
    });
    await t.test("late fee review creates an assigned, audited finance case without changing the charge", async () => {
      const operation=randomUUID();
      const report=async()=> (await one(db,"select public.report_appointment_late_fee($1,$2,'Review the late fee on this appointment') as id",[paid.id,operation])).id;
      await actor(owner);
      await deny(report,{code:"42501"});
      await actor(customer);
      const caseId=await report();
      assert.equal(await report(),caseId);
      const work=async (command,value="") => (await one(db,"select public.favored_hq_case_work($1,$2,$3,$4) as item",
        [caseId,randomUUID(),command,value])).item;
      await deny(()=>work("read"),{code:"42501"});
      await actor(finance);
      assert.equal((await work("read")).topic,"late_fee");
      assert.equal((await work("assign")).mine,true);
      assert.equal((await work("priority","urgent")).priority,"urgent");
      assert.equal((await work("note","Confirm the provider amount before any decision")).notes.length,1);
      assert.equal((await work("unassign")).assigned,false);
      await admin();
      assert.equal((await one(db,"select count(*)::int as count from trust_ops.audit where subject=$1 and action like 'case_%'",[caseId])).count,4);
      await worker();
    });

    await t.test("direct installments reconcile merchant cash and one platform fee after a lost Checkout response", async () => {
      const item = await booking(12, 25000);
      const merchant = `acct_Direct${item.id.replaceAll("-", "")}`;
      await admin();
      await db.query("insert into stripe_sandbox.merchant_accounts(business_id,account_id) values($1,$2)", [business,merchant]);
      await deny(() => db.query("update stripe_sandbox.sellers set account_id=$2 where business_id=$1", [business,merchant]), { code: "23514" });
      await actor(customer);
      await deny(() => db.query("select public.booking_quote_accept($1,$2)",[item.id,item.quote]),{code:"42501"});
      await worker();
      config.direct = { account: merchant, businesses: [business] };
      config.connectWebhookSecret = "whsec_connected_fixture";
      fake.capacity.manual = false;
      const create = fake.api.checkout.sessions.create;
      fake.api.checkout.sessions.create = async (...args) => {
        await create(...args);
        throw new Error("simulated lost provider response");
      };
      await assert.rejects(() => checkout(item), /lost provider response/);
      fake.api.checkout.sessions.create = create;
      const url = await checkout(item);
      assert.equal(await checkout(item), url);
      const deposit = fake.capture(url, "available", 483);
      await deny(() => db.query("update stripe_sandbox.payment_routes set merchant_account_id=null where booking_id=$1",
        [item.id]),{code:"42501"});
      assert.equal((await one(db,"select stripe_sandbox.apply_capture($1,$2,$3,5299,'usd') as state",
        [fake.records.sessions.get(url.split("/").at(-1)).metadata.c2_attempt,
          deposit.payment_intent,deposit.id])).state,"conflict");
      const feeId = "fee_" + item.id.replaceAll("-", "");
      const platformFee = fake.cash(feeId, 299, 0, "application_fee");
      fake.api.applicationFees = {
        retrieve: async id => ({
          id, livemode: false, account: merchant, charge: deposit.id, amount: 299, amount_refunded: 0,
          currency: "usd", balance_transaction: platformFee.id,
        }),
      };
      await assert.rejects(() => event("application_fee.created", feeId), /awaiting the connected charge/);
      assert.equal(await status(item.id), "awaiting_confirmation");
      await event("checkout.session.completed", url.split("/").at(-1), merchant, true);
      await event("payment_intent.succeeded", deposit.payment_intent, merchant, true);
      await event("application_fee.created", feeId);
      assert.equal(await status(item.id), "confirmed");
      await admin();
      await db.query("update public.bookings set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1", [item.id]);
      await actor(owner);
      await db.query("select public.booking_transition($1,'start','',null)", [item.id]);
      await db.query("select public.booking_transition($1,'complete','',null)", [item.id]);
      await actor(customer);
      const { invoice } = await one(db, "select public.favored_individual_invoice($1) invoice", [item.id]);
      await worker();
      const balanceUrl = await checkout(item,"balance",invoice.revision);
      const balance = fake.capture(balanceUrl, "available", 610);
      assert.equal(balance.application_fee_amount, undefined);
      await event("checkout.session.completed", balanceUrl.split("/").at(-1), merchant, true);
      const ledger = await db.query(`select c.phase,c.gross,x.fee::int,x.net::int
        from stripe_sandbox.charges c join stripe_sandbox.cash x on x.transaction_id=c.balance_txn and x.account_id=$2
        where c.booking_id=$1 order by c.gross`, [item.id,merchant]);
      assert.deepEqual(ledger.rows, [
        { phase:"deposit", gross:5299, fee:483, net:4816 },
        { phase:"balance", gross:20000, fee:610, net:19390 },
      ]);
      assert.equal((await one(db,"select sum(cents)::int n from stripe_sandbox.application_fees where merchant_account_id=$1",[merchant])).n,299);
      await queueTransfers(db,item.id);
      assert.equal((await one(db,`select count(*)::int n from stripe_sandbox.transfers t
        join stripe_sandbox.charges c on c.id=t.charge_id where c.booking_id=$1`,[item.id])).n,0);
      assert.equal((await one(db,"select stripe_sandbox.first_acquisition($1) eligible",[item.id])).eligible,false);

      const noticeCount = async caseId => (await one(db, "select public.trust_read('notices',null) as data"))
        .data.filter(notice => notice.subject === caseId).length;

      async function approveRefund(charge, cents, kind = "refund") {
        await actor(customer);
        const { id } = await one(db, "select public.trust_write('report',$1) as id", [{
          operation: randomUUID(), target: item.id, kind, body: "Review the documented service outcome",
        }]);
        await actor(finance);
        const approval = { operation: randomUUID(), target: id, outcome: "refund", charge: charge.id, cents,
          body: "Verified the appointment records and approved the requested refund" };
        await db.query("select public.trust_write('case_decide',$1)", [approval]);
        await db.query("select public.trust_write('case_decide',$1)", [approval]);
        await actor(customer);
        const noticesBeforeDispatch = await noticeCount(id);
        await worker();
        const job = await one(db, "select * from stripe_sandbox.jobs where operation_key=$1", ["refund:" + charge.id]);
        return { ...job, noticesBeforeDispatch };
      }

      const originalDepositJob = await approveRefund(deposit, 5299);
      // Exercise the V1 worker guard with the approved job reference and the
      // exact accounting basis. The Pass 2.1 SQL suite verifies job creation.
      const depositJob = { ...originalDepositJob, input: { ...originalDepositJob.input, v1_basis: {
        principal: 5000, fee: 299, refunded_before: 0, fee_before: 0, fee_ref: feeId,
      } } };
      await assert.rejects(() => dispatchSandboxJob(db, fake.api, config, {
        ...depositJob, input: { ...depositJob.input, v1_basis: { ...depositJob.input.v1_basis, refunded_before: 1 } },
      }), /latest merchant charge/);
      await assert.rejects(() => dispatchSandboxJob(db, fake.api, config, { ...depositJob, id: randomUUID() }), /policy or finance authorization/);
      fake.capacity.available = 5298;
      await assert.rejects(() => dispatchSandboxJob(db, fake.api, config, depositJob), { type: "SandboxMerchantRefundUnfunded" });
      assert.equal(deposit.amount_refunded, 0);
      fake.capacity.available = 5299;

      const dispute = fake.put(fake.records.disputes, { id: "dp_" + randomUUID().replaceAll("-", ""), livemode: false, charge: deposit.id,
        amount: 5299, status: "needs_response", reason: "fraudulent", evidence_details: { due_by: fake.now() + 86400 },
        balance_transactions: [fake.cash(deposit.id, -5299, 0, "adjustment")] });
      const fraudWarning = { id: "issfr_" + deposit.id, livemode: false, charge: deposit.id, fraud_type: "unauthorized_use_of_card",
        actionable: true, created: fake.now(), payment_intent: deposit.payment_intent };
      fake.api.radar = { earlyFraudWarnings: { retrieve: async (id, _, scope) => {
        assert.equal(id, fraudWarning.id);
        assert.equal(scope.stripeAccount, merchant);
        return fraudWarning;
      } } };
      await event("radar.early_fraud_warning.created", fraudWarning.id, merchant, true);
      const warning = await one(db, "select owner_account_id, charge_id, actionable from stripe_sandbox.radar_warnings where id=$1",
        [fraudWarning.id]);
      assert.deepEqual(warning, { owner_account_id: merchant, charge_id: deposit.id, actionable: true });
      await event("charge.dispute.created", dispute.id, merchant, true);
      {
        const exportEvidence = async () => (await one(db,"select public.export_chargeback_evidence($1) as evidence",[dispute.id])).evidence;
        await actor(customer);
        await deny(exportEvidence,{code:"42501"});
        await actor(finance);
        const { results }=await one(db,"select public.favored_hq_operations('dispute',$1) as results",[dispute.id]);
        assert.equal(results[0].merchant,merchant);
        const { record }=await one(db,"select public.favored_hq_operations('individual',$1) as record",[item.id]);
        assert.equal(record["captured cents"],25299);
        assert.equal(record["net platform fee cents"],299);
        const evidence=await exportEvidence();
        assert.equal(evidence.originalPayer,customer);
        assert.equal(evidence.capturedCents,5299);
        assert.equal(evidence.reason,"fraudulent");
        assert.equal(new Date(evidence.responseDueAt).getTime(),dispute.evidence_details.due_by*1000);
        await admin();
        assert.equal((await one(db,"select count(*)::int as count from trust_ops.audit where action='chargeback_evidence_export' and subject=$1",[dispute.id])).count,1);
        await worker();
      }
      fraudWarning.actionable = false;
      await event("radar.early_fraud_warning.updated", fraudWarning.id, merchant, true);
      assert.equal((await one(db, "select actionable from stripe_sandbox.radar_warnings where id=$1", [fraudWarning.id])).actionable, false);
      await assert.rejects(() => dispatchSandboxJob(db, fake.api, config, depositJob), /conflict/);
      dispute.status = "won";
      await event("charge.dispute.closed", dispute.id, merchant, true);

      const originalCreateRefund = fake.api.refunds.create;
      fake.api.refunds.create = async (...args) => {
        await originalCreateRefund(...args);
        throw new Error("lost refund response");
      };
      await assert.rejects(() => dispatchSandboxJob(db, fake.api, config, depositJob), /lost refund response/);
      fake.api.refunds.create = originalCreateRefund;
      const refundId = await dispatchSandboxJob(db, fake.api, config, { ...depositJob, started_at: new Date() });
      const refund = fake.records.refunds.get(refundId);
      assert.equal(refund.refund_application_fee, true);
      await event("refund.updated", refundId, merchant, true);
      assert.deepEqual(await one(db, "select count(*)::int n, sum(amount)::int cents from stripe_sandbox.refunds where charge_id=$1",
        [deposit.id]), { n: 1, cents: 5299 });
      assert.equal((await one(db, "select account_id from stripe_sandbox.cash where transaction_id=$1",
        [refund.balance_transaction])).account_id, merchant);
      const feeRefundCash = fake.cash("fr_" + feeId, -299, 0, "application_fee_refund");
      const originalFee = fake.api.applicationFees.retrieve;
      fake.api.applicationFees.retrieve = async id => ({ ...await originalFee(id), amount_refunded: 299 });
      fake.api.applicationFees.listRefunds = async function* () { yield { balance_transaction: feeRefundCash.id }; };
      await event("application_fee.refunded", feeId);
      assert.equal((await one(db, "select refunded_cents from stripe_sandbox.application_fees where id=$1",[feeId])).refunded_cents,299);

      const balanceJob = await approveRefund(balance, 500, "dispute");
      fake.capacity.available = 500;
      fake.api.refunds.create = async (...args) => {
        const pending = await originalCreateRefund(...args);
        pending.status = "pending";
        return pending;
      };
      const partialId = await dispatchSandboxJob(db, fake.api, config, balanceJob);
      const partial = fake.records.refunds.get(partialId);
      assert.equal(partial.refund_application_fee, false);
      await event("refund.updated", partialId, merchant, true);
      assert.equal((await one(db, "select status from stripe_sandbox.refunds where id=$1", [partialId])).status, "pending");
      partial.status = "failed";
      partial.failure_balance_transaction = fake.cash(partialId, 500, 0, "refund_failure").id;
      await event("refund.failed", partialId, merchant, true);
      assert.equal((await one(db, "select status from stripe_sandbox.refunds where id=$1", [partialId])).status, "failed");
      await actor(customer);
      for (const [job, added] of [[depositJob, 1], [balanceJob, 2]]) {
        assert.equal(await noticeCount(job.input.case), job.noticesBeforeDispatch + added);
      }
    });
    await t.test("one welcome reward earns after five paid completions and reverses on refund", async () => {
      await actor(customer);
      await db.query("select public.set_visit_followups(true)");
      const paid=[];
      const reserves=()=>one(db,`select jsonb_agg(jsonb_build_array(delta_cents,target_cents) order by id) as entries
        from platform_ops.reward_earmark_entries where customer_id=$1`,[customer]);
      for (const day of [33,34,35,36,37]) {
        const item=await booking(day,5000);
        const url=await checkout(item);
        const charge=fake.capture(url,"available",400);
        await event("payment_intent.succeeded",charge.payment_intent,config.direct.account,true);
        await admin();
        await db.query("update public.booking_requests set status='completed' where id=$1",[item.id]);
        await db.query("select booking_engine.event($1,$2,$3,'completed','confirmed','completed')",[item.id,owner,item.quote]);
        paid.push({ charge: charge.id, booking:item.id });
      }
      await actor(customer);
      const read=()=>one(db,"select public.welcome_reward_summary() as reward",[]);
      assert.deepEqual((await read()).reward,{count:5,amount:500,state:"earned",eligible:true,redemption_enabled:false,
        requirements:"Complete five eligible individual appointments booked through Favored. Deposits and booking fees must be paid through Favored; cash or supported external balance payments still qualify."});
      await deny(()=>reserves(),{code:"42501"});
      await admin();
      assert.deepEqual((await reserves()).entries.slice(-5),[[100,100],[100,200],[100,300],[100,400],[100,500]]);
      for (const [i,item] of paid.entries()) {
        const feeId="fee_"+randomUUID().replaceAll("-","");
        const balance=i===1?null:fake.cash(feeId,299,0,"application_fee",i===0?"pending":"available");
        if (balance) await db.query(`insert into stripe_sandbox.cash
          (account_id,transaction_id,source_id,kind,currency,gross,fee,net,availability,available_at)
          values($1,$2,$3,'application_fee','usd',299,0,299,$4,now())`,
          [config.platform,balance.id,feeId,balance.status]);
        await db.query(`insert into stripe_sandbox.application_fees
          (id,charge_id,merchant_account_id,cents,balance_txn) values($1,$2,$3,299,$4)`,
          [feeId,item.charge,config.direct.account,balance?.id??null]);
      }
      const treasury=async()=> (await one(db,"select platform_ops.sandbox_treasury_summary($1) as summary",[config.platform])).summary;
      const summary=await treasury();
      assert.equal(summary.earned_reward_obligations,500);
      assert.equal(summary.internal_earmark_target,500);
      assert.equal(summary.reserved_reward_obligations,0);
      assert.equal(summary.gross_platform_fees,1794);
      assert.equal(summary.platform_fee_reversals,299);
      assert.equal(summary.settled_platform_fee_net,897);
      assert.equal(summary.pending_platform_fee_gross,299);
      assert.equal(summary.unmatched_platform_fee_gross,299);
      assert.equal((await one(db,"select platform_ops.sandbox_treasury_summary($1) as summary",[config.direct.account])).summary.settled_platform_fee_net,0);
      const discounted = await booking(48,15000);
      await admin();
      const operation = randomUUID();
      const reserve = (operationId, method) => one(db,"select platform_ops.reserve_fixture_reward($1,$2,$3,$4,$5,$6) id",
        [operationId,customer,discounted.id,discounted.quote,config.direct.account,method]);
      const rewardEvent = (key, kind, ref=null, amount=null, redemption=operation) => one(db,
        "select platform_ops.apply_fixture_reward_event($1,$2,$3,$4,$5) state",[key,redemption,kind,ref,amount]);
      const available = async () => Number((await one(db,"select platform_ops.reward_fixture_balance() cents")).cents);
      await deny(()=>reserve(operation,"fee_waiver"),{code:"22023",message:/Insufficient settled/});
      await db.query("insert into platform_ops.reward_fixture_funding values($1,500)",[randomUUID()]);
      assert.equal((await reserve(operation,"fee_waiver")).id,operation);
      assert.equal((await reserve(operation,"fee_waiver")).id,operation);
      await deny(()=>reserve(randomUUID(),"fee_waiver"),{code:"22023"});
      assert.equal(await available(),299);
      const peer = await connectLocalLedger();
      try {
        const {rows: [locks]}=await peer.query("select pg_try_advisory_lock(hashtextextended($1,8274)) customer,pg_try_advisory_lock(837401) treasury",[customer]);
        assert.deepEqual(locks,{customer:false,treasury:false});
      } finally { await peer.end(); }
      const failure=randomUUID();
      assert.equal((await rewardEvent(failure,"payment_failed")).state,"released");
      assert.equal((await rewardEvent(failure,"payment_failed")).state,"released");
      await deny(()=>rewardEvent(failure,"cancel"),{code:"22023",message:/Conflicting reward event/});
      assert.equal(await available(),500);
      const abandoned=randomUUID();
      await reserve(abandoned,"full_supplement");
      await db.query("update platform_ops.reward_redemptions set expires_at=now()-interval '1 minute' where id=$1",[abandoned]);
      assert.equal((await one(db,"select platform_ops.expire_fixture_rewards(10) n")).n,1);
      assert.equal(await available(),500);
      assert.equal((await rewardEvent(randomUUID(),"capture","ch_fixture_late",4799,abandoned)).state,"expired");
      const used=randomUUID();
      await reserve(used,"full_supplement");
      await deny(()=>rewardEvent(randomUUID(),"capture","ch_fixture_wrong",4800,used),{code:"22023"});
      assert.equal((await rewardEvent(randomUUID(),"capture","ch_fixture_ok",4799,used)).state,"captured");
      assert.equal((await rewardEvent(randomUUID(),"settlement","tr_fixture_ok",500,used)).state,"settled");
      assert.equal(await available(),0);
      assert.equal((await rewardEvent(randomUUID(),"partial_refund","re_fixture_partial",100,used)).state,"review");
      assert.equal(await available(),0);
      await deny(()=>rewardEvent(randomUUID(),"full_unwind","re_fixture_partial",100,used),{code:"22023"});
      assert.equal((await rewardEvent(randomUUID(),"full_unwind","re_fixture_full",4799,used)).state,"reversed");
      assert.equal(await available(),500);
      await actor(owner);
      assert.equal((await one(db,"select count(*)::int n from public.customer_reward_history()")).n,0);
      await actor(customer);
      assert.ok((await one(db,"select count(*)::int n from public.customer_reward_history()")).n>0);
      await admin();
      const losing=randomUUID();
      await reserve(losing,"full_supplement");
      const job=(await one(db,`select id,status from platform_ops.notification_outbox where payload->>'booking_id'=$1
        and payload->>'reminder_kind'='rewards'`,[paid[0].booking]));
      assert.equal(job.status,"queued");
      await db.query("update stripe_sandbox.charges set external_refunded=1 where id=$1",[paid[0].charge]);
      assert.deepEqual((await reserves()).entries.at(-1),[-100,400]);
      assert.equal((await one(db,"select state from platform_ops.reward_redemptions where id=$1",[losing])).state,"released");
      assert.equal(await available(),500);
      assert.equal((await treasury()).earned_reward_obligations,0);
      await db.query("update platform_ops.notification_outbox set status='sending' where id=$1",[job.id]);
      assert.equal((await one(db,"select platform_ops.reminder_send_allowed($1) as allowed",[job.id])).allowed,false);
      await actor(customer);
      assert.deepEqual((await read()).reward,{count:4,amount:500,state:"reversed",eligible:false,redemption_enabled:false,
        requirements:"Complete five eligible individual appointments booked through Favored. Deposits and booking fees must be paid through Favored; cash or supported external balance payments still qualify."});
      await db.query("select public.set_visit_followups(false)");
    });
    await t.test("instant booking holds one slot and confirms only from connected-account payment", async () => {
      await admin();
      const merchant = config.direct.account;
      const terms = "Sandbox cancellation terms for instant booking.";
      await db.query("insert into public.booking_settings(business_id,cancellation_terms) values($1,$2) on conflict(business_id) do update set cancellation_terms=excluded.cancellation_terms",[business,terms]);
      const instantService = (await one(db,"insert into public.services(business_id,name,duration_minutes,labor_cents,booking_mode) values($1,'Instant braids',60,20000,'instant') returning id",[business])).id;
      const id = randomUUID();
      const { starts } = await one(db,"select ((now() at time zone 'UTC')::date + 27 + time '10:00') at time zone 'UTC' as starts");
      const reserve = async (key, cents=20000, time=starts) => (await one(db,
        "select stripe_sandbox.reserve_instant($1,$2,$3,$4,$5,'{}'::uuid[],$6,60,$7,$8,'') as quote",
        [customer,key,slug,instantService,time,cents,terms,merchant])).quote;
      await actor(customer);
      await deny(()=>reserve(id),{code:"42501"});
      await worker();
      await deny(()=>reserve(id,19999),{code:"22023"});
      const quote = await reserve(id);
      assert.equal(await reserve(id),quote);
      await deny(()=>reserve(randomUUID()),{code:"23P01"});
      await actor(owner);
      await deny(()=>db.query("select public.booking_quote_offer($1,$2,$3,60,20000,0,false)",[id,randomUUID(),starts]),{code:"22023"});
      await admin();
      assert.equal((await one(db,"select count(*)::int n from public.booking_events where request_id=$1 and kind in ('requested','quoted')",[id])).n,0);
      await worker();
      const url = await checkout({id,quote});
      assert.equal(await status(id),"awaiting_confirmation");
      const charge = fake.capture(url,"available",400);
      await event("payment_intent.succeeded",charge.payment_intent,merchant,true);
      assert.equal(await status(id),"confirmed");
      await admin();
      assert.equal((await one(db,"select count(*)::int n from public.bookings where id=$1",[id])).n,1);
      assert.equal((await one(db,"select count(*)::int n from platform_ops.notification_outbox where payload->>'booking_id'=$1 and purpose='confirmation'",[id])).n,2);

      const abandoned = randomUUID();
      const alternate = new Date(starts.getTime()+86400000);
      await worker();
      const lateQuote=await reserve(abandoned,20000,alternate);
      const lateUrl=await checkout({id:abandoned,quote:lateQuote});
      await admin();
      await db.query("update public.booking_reservations set expires_at=clock_timestamp()-interval '1 second' where quote_id=$1",[lateQuote]);
      await worker();
      assert.ok(await reserve(randomUUID(),20000,alternate));
      const late=fake.capture(lateUrl,"available",400);
      await event("payment_intent.succeeded",late.payment_intent,merchant,true);
      const payment=await one(db,"select disposition from stripe_sandbox.charges where booking_id=$1",[abandoned]);
      assert.equal(payment.disposition,"refund_due");
      await actor(owner);
      await db.query("select public.save_stylist_policy($1,$2,0,false)",[instantService,{deposit_percent:30}]);
      await db.query("select public.save_stylist_policy($1,'{}',1,true)",[instantService]);
      await worker();
      const percentageId=randomUUID();
      const percentageQuote=await reserve(percentageId,20000,new Date(starts.getTime()+2*86400000));
      const percentageUrl=await checkout({id:percentageId,quote:percentageQuote});
      assert.equal(fake.records.sessions.get(percentageUrl.split("/").at(-1)).amount_total,6299);
      assert.equal(fake.records.sessions.get(url.split("/").at(-1)).amount_total,5299);
      await actor(owner);
      await db.query("select public.save_stylist_policy($1,$2,0,false)",[instantService,{consultation:true}]);
      await db.query("select public.save_stylist_policy($1,'{}',1,true)",[instantService]);
      await worker();
      assert.equal((await one(db,"select stripe_sandbox.instant_terms($1,$2,$3) as terms",[slug,instantService,merchant])).terms,null);
      await deny(()=>reserve(randomUUID(),20000,new Date(starts.getTime()+3*86400000)),{code:"22023"});
    });
  } finally {
    await raw.query("rollback");
    await raw.end();
  }
});

test("Stripe-managed sandbox enrollment recovers a lost creation response once", async () => {
  const raw=await connectLocalLedger();
  const owner=randomUUID();
  const business=randomUUID();
  const config={platform:"acct_EnrollmentFixturePlatform",merchantSelfOnboarding:true};
  const db={query(sql,args){
    const transaction={begin:"savepoint enrollment_write",commit:"release savepoint enrollment_write",
      rollback:"rollback to savepoint enrollment_write"};
    return raw.query(transaction[sql]??sql,args);
  }};
  let created;
  let requests=0;
  const stripe={v2:{core:{accounts:{
    create:async(input,options)=>{
      requests++;
      assert.equal(input.dashboard,"full");
      assert.deepEqual(input.defaults.responsibilities,{fees_collector:"stripe",losses_collector:"stripe"});
      assert.equal(input.configuration.merchant.capabilities.card_payments.requested,true);
      assert.equal(options.idempotencyKey,`favored-sandbox-merchant:${input.metadata.favored_merchant_enrollment}`);
      created={...input,id:"acct_EnrollmentFixtureMerchant",livemode:false,
        configuration:{merchant:{applied:true}}};
      throw new Error("Provider response interrupted");
    },
    list:async function*(){yield created;},
    retrieve:async account=>{assert.equal(account,created.id);return created;},
  }}}};
  try{
    await raw.query("begin");
    await raw.query("grant beauty_sandbox_worker to current_user");
    await raw.query("insert into auth.users(id,aud,role,email,email_confirmed_at) values($1,'authenticated','authenticated',$2,now())",
      [owner,`${owner}@merchant-fixture.example.test`]);
    await raw.query(`insert into public.businesses(id,owner_id,slug,name,professional_name,city,region,timezone,status)
      values($1,$2,$3,'Enrollment fixture','Sandbox stylist','Des Moines','IA','UTC','draft')`,
      [business,owner,`merchant-fixture-${owner.slice(0,8)}`]);
    await raw.query("set local role beauty_sandbox_worker");
    await assert.rejects(()=>enrollSandboxMerchant(db,stripe,config,business),/response interrupted/);
    assert.equal(await enrollSandboxMerchant(db,stripe,config,business),created.id);
    assert.equal(await enrollSandboxMerchant(db,stripe,config,business),created.id);
    assert.equal(requests,1);
    assert.deepEqual(await one(db,"select account_id from stripe_sandbox.merchant_accounts where business_id=$1",[business]),
      {account_id:created.id});
  }finally{
    await raw.query("rollback");
    await raw.end();
  }
});
