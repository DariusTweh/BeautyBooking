import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import pg from "pg";
import { confirmEmail, signUp } from "./auth";

test("HQ enforces staff and finance access and renders its queues across viewport sizes", async ({ page, request }, info) => {
  test.setTimeout(90_000);
  const connection = new URL(process.env.PASS_A_TEST_DB_URL ?? "");
  if (connection.hostname !== "127.0.0.1") throw new Error("HQ fixtures require a local database.");
  const db = new pg.Client({ connectionString: connection.href });
  await db.connect();
  const email = `hq-${randomUUID()}@example.test`;
  const caseId = randomUUID();
  let user: string | undefined;
  try {
    await signUp(page, email);
    await page.goto(await confirmEmail(request, email));
    await expect(page).toHaveURL(/\/account$/);
    expect((await page.goto("/admin"))?.status()).toBe(404);
    expect((await page.goto("/admin/directory"))?.status()).toBe(404);
    const result = await db.query("select id from auth.users where email=$1", [email]);
    user = result.rows[0].id;
    await db.query("insert into trust_ops.staff(user_id,role) values($1,'verification')", [user]);

    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Favored HQ" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sandbox financial activity" })).toHaveCount(0);
    const range = page.getByRole("navigation", { name: "Overview date range" });
    await range.getByRole("link", { name: "Last 90 days" }).click();
    await expect(page).toHaveURL(/\/admin\?days=90$/);
    await expect(range.getByRole("link", { name: "Last 90 days" })).toHaveAttribute("aria-current", "page");

    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 950 });
      await expect(page.getByText("No verification requests.")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: info.outputPath(`hq-empty-${width}.png`), animations: "disabled" });
    }

    await db.query("insert into trust_ops.staff(user_id,role) values($1,'support'),($1,'finance')", [user]);
    await db.query(`insert into trust_ops.cases(id,business_id,opened_by,kind)
      select $1,id,$2,'impersonation' from public.businesses where slug='desert-braid-studio'`, [caseId, user]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Sandbox financial activity" })).toBeVisible();
    const row = page.getByRole("link", { name: /Impersonation report.*Desert Braid Studio/ });
    await expect(row).toBeVisible();
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 950 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: info.outputPath(`hq-populated-${width}.png`), animations: "disabled" });
    }
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/admin/cases/${caseId}$`));
    await expect(page.getByRole("link", { name: "Back to Favored HQ" })).toBeVisible();
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 950 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath(`hq-case-${width}.png`), animations: "disabled" });
    }
    await page.getByRole("link", { name: "Back to Favored HQ" }).click();
    await page.getByRole("link", { name: "Directory" }).click();
    await expect(page).toHaveURL("/admin/directory");
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 950 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath(`hq-directory-empty-${width}.png`), animations: "disabled" });
    }
    await page.getByRole("searchbox", { name: "Business or professional name" }).fill("Desert Braid");
    await page.getByRole("button", { name: "Find stylist" }).click();
    const stylistResult = page.getByText("Desert Braid Studio · Mara Vale · Las Vegas, NV", { exact: true });
    await stylistResult.click();
    await expect(stylistResult.locator("..").getByText("Weekly availability")).toBeVisible();
    await page.getByLabel("Customer email").fill(email);
    await page.getByRole("button", { name: "Find customer" }).click();
    await expect(page.getByRole("heading", { name: "Welcome reward" })).toBeVisible();
    await expect(page).toHaveURL("/admin/directory");
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 950 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: info.outputPath(`hq-directory-populated-${width}.png`), animations: "disabled" });
    }
  } finally {
    if (user) await db.query("delete from trust_ops.staff where user_id=$1", [user]);
    await db.query("delete from trust_ops.cases where id=$1", [caseId]);
    await db.end();
  }
});
