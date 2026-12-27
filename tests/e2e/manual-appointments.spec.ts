import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, test } from "@playwright/test";
import { openWorkspaceMenu, confirmEmail, signUp } from "./auth";

test("a stylist creates a client, books manually and records an external payment on mobile", async ({ page, request }) => {
  test.setTimeout(60_000);
  const raw = process.env.PASS_A_TEST_DB_URL;
  if (!raw || new URL(raw).hostname !== "127.0.0.1") throw new Error("The test needs loopback PostgreSQL.");
  const suffix = randomUUID().slice(0, 8);
  const email = `overnight-manual-${suffix}@example.test`;
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(page, email);
  await page.goto(await confirmEmail(request, email));
  await expect(page).toHaveURL("/account");

  const db = new Client({ connectionString: raw });
  await db.connect();
  let day: string;
  try {
    const { rows: [owner] } = await db.query("select id from auth.users where email=$1", [email]);
    const { rows: [business] } = await db.query(`insert into public.businesses(owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
      values($1,$2,'Manual Appointment Studio','Fixture Stylist','Des Moines','IA','UTC','public','published') returning id`,
    [owner.id, `night-manual-${suffix}`]);
    await db.query("insert into public.services(business_id,name,duration_minutes,labor_cents) values($1,'Knotless braids',60,8500)", [business.id]);
    await db.query("insert into public.availability_rules(business_id,weekday,opens,closes) select $1,w,480,1200 from generate_series(0,6) w", [business.id]);
    day = (await db.query("select to_char((now() at time zone 'UTC')::date+2,'YYYY-MM-DD') as local_day")).rows[0].local_day;
  } finally {
    await db.end();
  }
  await page.goto("/pro/calendar/manual/new");
  await page.getByLabel("Client name").fill("Fixture Client");
  await page.getByLabel("Private stylist notes").fill("Private fixture preference");
  await page.getByRole("button", { name: "Add client" }).click();
  await expect(page.getByLabel("Client", { exact: true }).locator("option:checked")).toHaveText("Fixture Client");
  await page.getByLabel("Appointment start").fill(`${day}T10:00`);
  await page.getByLabel("Requested deposit (USD)").fill("15");
  await page.getByRole("button", { name: "Add appointment" }).click();
  await expect(page.getByRole("heading", { name: "Knotless braids" })).toBeVisible();
  await expect(page.getByText("Unpaid", { exact: true })).toBeVisible();

  await page.getByText("Record external payment", { exact: true }).click();
  await page.getByLabel("Total paid outside Favored (USD)").fill("15");
  await page.getByRole("button", { name: "Save external payment" }).click();
  await expect(page.getByText("Recorded by the stylist as paid outside Favored.")).toBeVisible();
  await expect(page.getByText("Remaining recorded balance · $70.00")).toBeVisible();
  if (process.env.FAVORED_NIGHT_SCREENSHOTS === "true") {
    await page.screenshot({ path: "docs/overnight/manual-appointment-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1050 });
    await page.screenshot({ path: "docs/overnight/manual-appointment-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
  }

  await page.getByRole("link", { name: "Back to calendar" }).click();
  await expect(page.getByRole("link", { name: /Knotless braids.*Fixture Client/ })).toBeVisible();
  await openWorkspaceMenu(page);
  await page.getByRole("navigation", { name: "Professional navigation" }).getByRole("link", { name: "Clients" }).click();
  await page.getByLabel("Search clients by name").fill("Fixture");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("link", { name: "Fixture Client" }).click();
  await expect(page.getByRole("link", { name: "Knotless braids" })).toBeVisible();
  await expect(page.getByLabel("Private stylist notes")).toHaveValue("Private fixture preference");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
