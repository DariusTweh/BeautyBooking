import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import pg from "pg";
import { confirmEmail, signUp } from "./auth";

test("local reward preview compares both funding options without opening Checkout", async ({ page, request }, info) => {
  test.skip(process.env.FAVORED_REWARD_CHECKOUT_PREVIEW !== "true", "Requires the isolated local reward preview fixture.");
  const connection = new URL(process.env.PASS_A_TEST_DB_URL ?? "");
  if (connection.hostname !== "127.0.0.1") throw new Error("The reward fixture requires local Supabase.");
  const db = new pg.Client({ connectionString: connection.href });
  const email = `reward-preview-${randomUUID()}@example.test`;
  const booking = randomUUID();
  await db.connect();
  try {
    await signUp(page, email);
    await page.goto(await confirmEmail(request, email));
    await expect(page).toHaveURL(/\/account$/);
    const { rows: [fixture] } = await db.query(`select b.owner_id, b.slug, s.id as service,
      (select id from auth.users where email=$2) as customer,
      ((now() at time zone 'UTC')::date+3+time '10:00') at time zone 'UTC' as starts
      from public.businesses b join public.services s on s.business_id=b.id
      where b.id=$1 and b.slug like 'reward-preview-%' limit 1`, [process.env.STRIPE_SANDBOX_DIRECT_BUSINESS, email]);
    expect(fixture?.customer).toBeTruthy();
    const actor = async (id: string) => {
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: id })]);
      await db.query("set local role authenticated");
    };
    await db.query("begin");
    await actor(fixture.customer);
    await db.query("select public.booking_request_create($1,$2,$3,$4,'',false)", [booking, fixture.slug, fixture.service, fixture.starts]);
    await actor(fixture.owner_id);
    await db.query("select public.booking_quote_offer($1,$2,$3,60,15000,0,false)", [booking, randomUUID(), fixture.starts]);
    await db.query("reset role");
    await db.query("commit");

    await page.goto(`/bookings/${booking}`);
    await expect(page.getByText("Welcome reward preview")).toHaveCount(0);
    await db.query("insert into platform_ops.welcome_rewards(customer_id,state) values($1,'earned')", [fixture.customer]);
    await page.reload();
    const preview = page.getByRole("group", { name: "Welcome reward preview" });
    await expect(preview).toBeVisible();
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await preview.getByRole("radio", { name: /Keep the booking fee/ }).check();
      await expect(preview).toContainText("Favored funds$5.00");
      await expect(preview).toContainText("Customer total in preview$47.99");
      await preview.getByRole("radio", { name: /Waive the booking fee/ }).check();
      await expect(preview).toContainText("Favored funds$2.01");
      await expect(preview).toContainText("Customer total in preview$47.99");
      await expect(preview).toContainText("Remaining service balance$100.00");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await preview.screenshot({ path: info.outputPath(`reward-preview-${width}.png`), animations: "disabled" });
    }
    await expect(page.getByRole("button", { name: "Accept quote and pay deposit" })).toBeVisible();
    const result = await db.query("select count(*)::int as count from stripe_sandbox.payment_routes where booking_id=$1", [booking]);
    expect(result.rows[0].count).toBe(0);
  } finally {
    await db.end();
  }
});
