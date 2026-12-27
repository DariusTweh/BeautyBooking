import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import pg from "pg";

const api = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
const database = new URL(process.env.PASS_A_TEST_DB_URL);
const app = new URL(process.env.FAVORED_REVIEW_ORIGIN ?? "http://127.0.0.1:3022");
for (const url of [api, database, app]) assert.equal(url.hostname, "127.0.0.1", "Review fixtures require loopback services.");
const folder = process.env.FAVORED_WORKFLOW_SCREENSHOTS ?? ".local/favored-workflow-review";
const financeOnly = process.env.FAVORED_VISUAL_FINANCE_ONLY === "true";
await mkdir(folder, { recursive: true });
const db = new pg.Client({ connectionString: database.href });
await db.connect();

const token = randomUUID().slice(0, 8);
const password = `Visual-fixture-${randomUUID()}`;
const auth = createClient(api.href, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const account = async role => {
  const email = `visual-${role}-${token}@example.test`;
  const { data, error } = await auth.auth.signUp({ email, password });
  if (error) throw error;
  assert(data.user?.id);
  await db.query("update auth.users set email_confirmed_at=now() where id=$1", [data.user.id]);
  return { id: data.user.id, email };
};
const owner = await account("stylist");
const customer = await account("client");
const empty = await account("empty");
const draft = await account("draft");
const slug = `sunday-studio-${token}`;
const [{ id: business }] = (await db.query(
  `insert into public.businesses(owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
   values($1,$2,'Sunday Studio','Imani Brooks','Oakland','CA','UTC','invite_only','published') returning id`, [owner.id, slug],
)).rows;
const [{ id: service }] = (await db.query(
  `insert into public.services(business_id,name,duration_minutes,labor_cents,buffer_minutes)
   values($1,'Knotless braids',60,8500,15) returning id`, [business],
)).rows;
const [{ id: client }] = (await db.query(
  `insert into public.stylist_clients(business_id,name,private_notes)
   values($1,'Maya Rivers','Local visual fixture. Prefers morning appointments.') returning id`, [business],
)).rows;
await db.query("insert into public.availability_rules(business_id,weekday,opens,closes) select $1,w,480,1200 from generate_series(0,6) w", [business]);
await db.query(`insert into public.businesses(owner_id,slug,name,professional_name,city,region,timezone,visibility,status,setup_step)
   values($1,$2,'Ivory Studio','Leah Jordan','Oakland','CA','UTC','public','draft',3)`, [draft.id, `ivory-studio-${token}`]);
const [{ local_day: day }] = (await db.query("select to_char((now() at time zone 'UTC')::date+2,'YYYY-MM-DD') as local_day")).rows;
const manual = randomUUID();
const booking = randomUUID();
await db.query("begin");
try {
  await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: owner.id })]);
  await db.query("set local role authenticated");
  await db.query("select public.write_manual_appointment('create',$1,$2)", [manual, {
    client, service, start: `${day}T10:00`, timezone: "UTC", minutes: 60, price_cents: 8500, deposit_cents: 1500,
  }]);
  await db.query("reset role");
  await db.query("update public.businesses set visibility='public' where id=$1", [business]);
  await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: customer.id })]);
  await db.query("set local role authenticated");
  await db.query("select public.booking_request_create($1,$2,$3,$4,'Prefers a morning visit.',false)",
    [booking, slug, service, `${day}T13:00:00Z`]);
  await db.query("reset role");
  await db.query("update public.businesses set visibility='invite_only' where id=$1", [business]);
  if (financeOnly) {
    const job = randomUUID();
    await db.query("insert into stripe_sandbox.sellers(business_id,account_id,standard_after) values($1,$2,now())",
      [business, `acct_Visual${token}`]);
    await db.query("insert into stripe_sandbox.jobs(id,operation,operation_key,input,status) values($1,'payout',$2,'{}','submitted')",
      [job, `visual-payout-${token}`]);
    await db.query(`insert into stripe_sandbox.payouts(job_id,business_id,gross,net,method,status,arrival_at)
      values($1,$2,12500,12500,'standard','pending',now()+interval '2 days')`, [job, business]);
  }
  await db.query("commit");
} catch (error) {
  await db.query("rollback");
  throw error;
} finally {
  await db.end();
}

const signedIn = [
  ["overview", "/pro", owner, "Welcome, Imani"],
  ["calendar", `/pro/calendar?date=${day}`, owner, "Calendar"],
  ["requests", "/pro/calendar?view=requests", owner, "Booking requests"],
  ["appointment", `/pro/calendar/${booking}`, owner, "Knotless braids"],
  ["appointment-evidence", `/pro/calendar/${booking}/evidence`, owner, "Appointment evidence"],
  ["manual-create", `/pro/calendar/manual/new?client=${client}`, owner, "Add appointment"],
  ["manual-detail", `/pro/calendar/manual/${manual}`, owner, "Knotless braids"],
  ["service-menu", "/pro/services", owner, "Services"],
  ["availability", "/pro/calendar/availability", owner, "Availability"],
  ["cancellation", "/pro/calendar/availability#booking-policies", owner, "Availability"],
  ["preparation", "/pro/calendar/availability#preparation", owner, "Availability"],
  ["earnings", "/pro/earnings", owner, "Earnings"],
  ["clients", "/pro/clients", owner, "Clients"],
  ["client-record", `/pro/clients/${client}`, owner, "Maya Rivers"],
  ["onboarding", "/pro/setup", draft, "Set up your stylist workspace"],
  ["booking-preview", "/pro/setup/preview", owner, "Booking with Imani Brooks"],
  ["profile-settings", "/pro/settings", owner, "Profile settings"],
  ["payment-settings", "/pro/settings/payments", owner, "Payment settings"],
  ["trust", "/pro/trust", owner, "Trust and safety"],
  ["invitations", "/pro/invites", owner, "Booking invitations"],
  ["groups", "/pro/groups", owner, /Group/],
  ["booking-page", "/pro/booking-page", owner, "My Booking Page"],
  ["help", "/pro/help", owner, "Help & Support"],
  ["notifications", "/pro/notifications", owner, "Notifications"],
  ["shortcuts", "/pro/more", owner, "Workspace shortcuts"],
  ["setup-empty", "/pro/setup", empty, "Set up your stylist workspace"],
  ["clients-empty", "/pro/clients", empty, "Clients"],
  ["services-empty", "/pro/services", draft, "Services"],
  ["calendar-empty", "/pro/calendar", draft, "Calendar"],
  ["requests-empty", "/pro/calendar?view=requests", draft, "Booking requests"],
  ["availability-empty", "/pro/calendar/availability", draft, "Availability"],
  ["appointment-unavailable", `/pro/calendar/${randomUUID()}`, owner, "Page unavailable"],
];

const browser = await chromium.launch();
try {
  for (const [width, height] of [[1440, 1000], [768, 1024], [390, 844]]) {
    const contextOptions = { viewport: { width, height }, reducedMotion: "reduce" };
    const snapshots = async (page, name, heading) => {
      await page.getByRole("heading", { name: heading, level: 1 }).waitFor({ timeout: 15000 });
      await page.evaluate(() => document.fonts.ready);
      const headingFont = await page.getByRole("heading", { name: heading, level: 1 }).evaluate(node => getComputedStyle(node).fontFamily);
      assert.match(headingFont, /Satoshi/i, `${name} heading uses ${headingFont}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 0, `${name} overflows ${width}px by ${overflow}px`);
      assert.equal(await page.locator(":is(.legacy-ui, .site-header, .site-footer):visible").count(), 0, name);
      await page.screenshot({ path: `${folder}/${name}-${width}.png`, fullPage: !["cancellation", "preparation"].includes(name) });
    };
    if (!financeOnly) {
      const publicContext = await browser.newContext(contextOptions);
      const publicPage = await publicContext.newPage();
      for (const [name, path, title] of [
        ["sign-in", "/sign-in", "Sign in"],
        ["stylist-sign-in", "/sign-in?intent=stylist", "Sign in to your stylist workspace"],
        ["sign-up", "/sign-up", "Create an account"],
        ["stylist-sign-up", "/sign-up?intent=stylist", "Create your stylist account"],
      ]) {
        await publicPage.goto(new URL(path, app).href);
        await snapshots(publicPage, name, title);
      }
      await publicContext.close();
    }
    for (const account of financeOnly ? [owner] : [owner, draft, empty]) {
      const context = await browser.newContext(contextOptions);
      const page = await context.newPage();
      await page.goto(new URL("/sign-in", app).href);
      await page.getByLabel("Email").fill(account.email);
      await page.getByLabel("Password").fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForURL(url => url.pathname === "/account");
      for (const [name, path, stylist, heading] of signedIn) {
        if (stylist.id !== account.id || (financeOnly && !["earnings", "payment-settings"].includes(name))) continue;
        await page.goto(new URL(path, app).href);
        if (name === "service-menu") await page.getByText("Details and advanced options", { exact: true }).first().click();
        if (name === "cancellation") await page.getByRole("heading", { name: "Quote and cancellation settings" }).scrollIntoViewIfNeeded();
        if (name === "preparation") await page.getByRole("heading", { name: "Preparation and reminders" }).scrollIntoViewIfNeeded();
        if (financeOnly && name === "earnings") await page.getByText("$125.00", { exact: true }).waitFor();
        await snapshots(page, financeOnly ? `${name}-sandbox` : name, heading);
      }
      await context.close();
    }
    console.log(`Verified Auth-backed workflow screenshots at ${width}px.`);
  }
} finally {
  await browser.close();
}
