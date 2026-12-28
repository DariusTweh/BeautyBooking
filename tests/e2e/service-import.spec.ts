import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import pg from "pg";
import { confirmEmail, signUp } from "./auth";

test("a stylist previews exact prices and imports only after confirming the service CSV", async ({ page, request }, info) => {
  test.setTimeout(75_000);
  const database = new URL(process.env.PASS_A_TEST_DB_URL ?? "");
  if (database.hostname !== "127.0.0.1") throw new Error("Service import fixtures require a local database.");
  const db = new pg.Client({ connectionString: database.href });
  await db.connect();
  const email = `service-import-${randomUUID()}@example.test`;
  let business: string | undefined;
  try {
    await signUp(page, email);
    await page.goto(await confirmEmail(request, email));
    const { rows } = await db.query(`insert into public.businesses(owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
      select id,$2,'Preview Studio','Preview Stylist','Des Moines','IA','America/Chicago','public','published'
      from auth.users where email=$1 returning id`, [email, `import-${randomUUID()}`]);
    business = rows[0].id;
    await page.goto("/pro/services?start=import");
    const csv = page.getByLabel("Service CSV");
    await expect(csv).toBeVisible();
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 950 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await csv.screenshot({ path: info.outputPath(`csv-empty-${width}.png`) });
    }
    await csv.setInputFiles({ name: "menu.csv", mimeType: "text/csv", buffer: Buffer.from(
      'name,price,duration_minutes\r\n"Braids, long",110.50,70\r\n"braids, LONG",42,30\r\n',
    ) });
    await page.getByRole("button", { name: "Preview services" }).click();
    const preview = page.getByRole("region", { name: "Service import preview" });
    await expect(preview).toContainText("$110.50");
    await expect(preview).toContainText("Duplicate, will be skipped");
    const saved = async () => (await db.query("select name,labor_cents,duration_minutes from public.services where business_id=$1", [business])).rows;
    expect(await saved()).toEqual([]);
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 950 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await preview.screenshot({ path: info.outputPath(`csv-preview-${width}.png`) });
    }
    await preview.getByRole("button", { name: "Import 1 service" }).click();
    await expect(page.getByText("1 service imported.")).toBeVisible();
    expect(await saved()).toEqual([{ name: "Braids, long", labor_cents: 11050, duration_minutes: 70 }]);
  } finally {
    if (business) await db.query("delete from public.businesses where id=$1", [business]);
    await db.end();
  }
});
