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
        const id = "cs_test_" + randomUUID().replaceAll("-", "");
        return put(records.sessions, { id, status: "open", livemode: false, currency: "usd", metadata: p.metadata,
          client_reference_id: p.client_reference_id, url: "https://checkout.stripe.com/c/pay/" + id,
          amount_total: p.line_items.reduce((cents, item) => cents + item.price_data.unit_amount, 0) });
      }),
      retrieve: async (id) => get(records.sessions, id),
      expire: async (id) => Object.assign(get(records.sessions, id), { status: "expired" }),
    } },
    paymentIntents: { retrieve: async (id) => get(records.intents, id) },
    charges: { retrieve: async (id, _, options) => {
      if (id.startsWith("py_")) assert.equal(options.stripeAccount, account);
      return get(records.charges, id);
    } },
    balanceTransactions: { retrieve: async (id) => get(records.cash, id) },
    refunds: {
      retrieve: async (id) => get(records.refunds, id),
      create: async (p, o) => create(o, () => {
        const charge = get(records.charges, p.charge);
        assert.ok(charge.amount_refunded + p.amount <= charge.amount_captured);
        charge.amount_refunded += p.amount;
        const id = "re_" + randomUUID().replaceAll("-", "");
        return put(records.refunds, { ...p, id, status: "succeeded",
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
      if (options) assert.equal(options.stripeAccount, account);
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
    disputes: { retrieve: async (id) => get(records.disputes, id) },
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
      metadata: session.metadata, latest_charge: ch, amount_received: amount });
    return put(records.charges, { id: ch, livemode: false, currency: "usd", payment_intent: pi, amount_captured: amount,
      amount_refunded: 0, disputed: false, paid: true, captured: true, payment_method_details: { type: "card" },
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
  async function booking(day) {
    const id = randomUUID();
    const { starts } = await one(db, `select ((now() at time zone 'UTC')::date + $1::integer + time '10:00') at time zone 'UTC' as starts`, [day]);
    await actor(customer);
    await db.query("select public.booking_request_create($1,$2,$3,$4,'',false)", [id, slug, service, starts]);
    await actor(owner);
    await db.query("select public.booking_quote_offer($1,$2,$3,60,20000,0,false)", [id, randomUUID(), starts]);
    const { pending_quote_id: quote } = await one(db, "select pending_quote_id from public.booking_requests where id=$1", [id]);
    assert.ok(quote);
    await worker();
    return { id, quote };
  }
  async function event(kind, object, account) {
    const id = "evt_" + randomUUID().replaceAll("-", "");
    const body = JSON.stringify({ id, type: kind, data: { object: { id: object } }, account, created: fake.now(), livemode: false });
    const header = sdk.webhooks.generateTestHeaderString({ payload: body, secret: config.webhookSecret });
    const parsed = verifySandboxEvent(sdk, Buffer.from(body), header, config);
    await storeSandboxEvent(db, parsed, platform);
    await storeSandboxEvent(db, parsed, platform);
    const row = await one(db, "select * from stripe_sandbox.inbox where id=$1", [id]);
    await handleInbox(db, fake.api, config, row);
    await handleInbox(db, fake.api, config, row);
    await db.query("update stripe_sandbox.inbox set processed_at=now() where id=$1", [id]);
    return row;
  }
  const checkout = (item, phase = "deposit") => ensureCheckout(db, fake.api, config, customer, item.id, item.quote, phase);
  const status = async (id) => (await one(db, "select status from stripe_sandbox.booking_status where id=$1", [id])).status;
  let paid, deposit, payoutJob;
  try {
    await raw.query("begin");
    await raw.query("grant beauty_sandbox_worker to current_user");
    await db.query(`insert into auth.users (id,aud,role,email,email_confirmed_at)
      select u,'authenticated','authenticated',u::text||'@stripe-fixture.example.test',now() from unnest($1::uuid[]) u`, [[owner, customer]]);
    business = (await one(db, `insert into public.businesses (owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
      values($1,$2,'Stripe Fixture','Test Stylist','Des Moines','IA','UTC','public','published') returning id`, [owner, slug])).id;
    service = (await one(db, `insert into public.services (business_id,name,duration_minutes,labor_cents,materials_cents)
      values($1,'Braids',60,20000,0) returning id`, [business])).id;
    await db.query(`insert into public.availability_rules(business_id,weekday,opens,closes)
      select $1,weekday,0,1440 from generate_series(0,6) weekday`, [business]);
    await db.query("insert into stripe_sandbox.sellers(business_id,account_id,standard_after) values($1,$2,now()+interval '1 day')",
      [business, fake.account]);

    await t.test("checkout uses the verified customer and confirms once from a signed capture", async () => {
      paid = await booking(2);
      await deny(() => ensureCheckout(db, fake.api, config, owner, paid.id, paid.quote, "deposit"), { code: "42501" });
      await actor(customer);
      await deny(() => db.query("select public.booking_quote_accept($1,$2)", [paid.id, paid.quote]), { code: "42501" });
      await worker();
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
      const item = await booking(5);
      // Fixture for a pre-gate confirmation.
      await admin();
      await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({sub: customer})]);
      await db.query("select booking_engine.quote_accept_without_payment_gate($1,$2)", [item.id, item.quote]);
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
      await actor(owner);
      const { id: alternate } = await one(db, `select public.booking_quote_offer($1,$2,
        $3::timestamptz+interval '2 hours',60,20000,0,false) as id`, [item.id, randomUUID(), before.starts_at]);
      await actor(customer);
      await db.query("select public.booking_quote_accept($1,$2)", [item.id, alternate]);
      const moved = await appointment();
      assert.equal(moved.active_quote_id, alternate);
      await worker();
      assert.equal(await recover(customer, alternate), url);
      const charge = fake.capture(url);
      await event("checkout.session.completed", url.split("/").at(-1));
      assert.equal(await status(item.id), "confirmed");
      assert.deepEqual(await one(db, "select gross,disposition from stripe_sandbox.charges where id=$1", [charge.id]),
        { gross: 5299, disposition: "accepted" });
      await deny(() => recover(), { code: "42501" });
      await actor(customer);
      assert.deepEqual(await appointment(), moved);
      await worker();
    });

    await t.test("a revised quote waits for an interrupted deposit session to expire", async () => {
      const item = await booking(8);
      const first = (await checkout(item)).split("/").at(-1);
      await admin();
      await db.query("update stripe_sandbox.checkouts set session_id=null where session_id=$1", [first]);
      await actor(owner);
      const { id: revised } = await one(db, `select public.booking_quote_offer($1,$2,
        (select requested_start from public.booking_requests where id=$1),60,18000,0,false) as id`, [item.id, randomUUID()]);
      await worker();
      await deny(() => checkout({ id: item.id, quote: revised }), { code: "22023" });
      // The provider expiration event can safely close an attempt even if
      // the earlier request lost the response before writing the session ID.
      await fake.api.checkout.sessions.expire(first);
      await event("checkout.session.expired", first);
      const second = await checkout({ id: item.id, quote: revised });
      assert.notEqual(second.split("/").at(-1), first);
      assert.equal((await one(db, `select count(*)::integer as n from stripe_sandbox.checkouts c
        join stripe_sandbox.snapshots s on s.id=c.snapshot_id where s.booking_id=$1 and c.status in ('creating','open')`, [item.id])).n, 1);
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
  } finally {
    await raw.query("rollback");
    await raw.end();
  }
});
