import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import pg from "pg";

test("legal center and HQ isolate drafts and display exact public and archived versions", async ({ page, request, browser, baseURL }, info) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const connection = new URL(process.env.PASS_A_TEST_DB_URL ?? "");
  const api = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  if (connection.hostname !== "127.0.0.1" || api.hostname !== "127.0.0.1") throw new Error("Legal fixtures require loopback services.");

  const db = new pg.Client({ connectionString: connection.href });
  const admin = createClient(api.href, process.env.SUPABASE_SERVICE_ROLE_KEY ?? "", { auth: { persistSession: false } });
  const token = randomUUID().slice(0, 8);
  const email = `legal-owner-${token}@example.test`;
  const password = `Local-legal-${randomUUID()}`;
  const archive = `qa-${token}-1`;
  const current = `qa-${token}-2`;
  const draft = `qa-${token}-3`;
  const base = "/legal/customer-terms";
  let owner: string | undefined;

  async function capture(view: Page, name: string, heading: string) {
    for (const width of [1440, 768, 390]) {
      await view.setViewportSize({ width, height: 950 });
      await view.evaluate(() => document.fonts.ready);
      const title = view.getByRole("heading", { name: heading, level: 1 });
      await expect(title).toBeVisible();
      expect(await title.evaluate(node => getComputedStyle(node).fontFamily)).toMatch(/Satoshi/i);
      expect(await view.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await view.screenshot({ path: info.outputPath(`${name}-${width}.png`), fullPage: true, animations: "disabled" });
    }
  }

  const publicContext = await browser.newContext({ baseURL, reducedMotion: "reduce" });
  await db.connect();
  try {
    const publicDocuments = await db.query("select public.favored_legal_public() versions");
    if (publicDocuments.rows[0].versions.length) throw new Error("Run against a local database without published agreements.");

    const publicView = await publicContext.newPage();
    await publicView.goto("/legal");
    await expect(publicView.getByText("There are no published agreements yet.")).toBeVisible();
    await capture(publicView, "legal-empty", "Legal Center");
    expect((await publicView.goto("/admin/legal"))?.status()).toBe(404);

    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) throw new Error("Could not create a local HQ test account.");
    owner = data.user.id;
    await db.query("insert into trust_ops.staff(user_id,role) values($1,'legal_owner')", [owner]);
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/account$/);
    await page.goto("/admin/legal");
    await expect(page.getByText("No cases recorded.")).toBeVisible();
    await capture(page, "hq-legal-before-fixture", "Legal administration");

    const fixtureBody = "## Appointment records\n\nLocal fixture agreement text. Favored participants can save a copy.";
    for (const [version, offset] of [[archive, 2], [current, 1], [draft, null]] as const) {
      await db.query(`insert into favored_legal.documents(slug,version,title,summary,body,approved_at,approved_by,effective_at)
        values('customer-terms',$1,'Fixture Customer Terms','How appointments and account access work.',$2,
        case when $3::integer is not null then now()-interval '10 days' end,$4,now()-make_interval(days=>$3))`,
      [version, fixtureBody, offset, owner]);
    }

    await publicView.goto("/legal");
    await expect(publicView.getByRole("heading", { name: "Archived agreements" })).toBeVisible();
    await expect(publicView.getByText(draft, { exact: false })).toHaveCount(0);
    await capture(publicView, "legal-populated", "Legal Center");
    const axe = await new AxeBuilder({ page: publicView }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(axe.violations).toEqual([]);
    await publicView.getByRole("link", { name: "Fixture Customer Terms", exact: true }).click();
    await expect(publicView).toHaveURL(new RegExp(`/${current}$`));
    await capture(publicView, "legal-version", "Fixture Customer Terms");
    const download = await request.get(`${base}/${archive}/download`);
    expect(download.ok()).toBe(true);
    expect(download.headers()["content-disposition"]).toContain("attachment");
    expect(await download.text()).toContain(`Version ${archive}`);
    expect((await request.get(`${base}/${draft}/download`)).status()).toBe(404);

    await publicView.goto("/sign-up");
    const acceptance = publicView.getByRole("checkbox", { name: "I accept the Favored agreements listed above." });
    await expect(acceptance).not.toBeChecked();
    await expect(acceptance).toHaveAttribute("required", "");
    await expect(publicView.getByRole("link", { name: /Fixture Customer Terms/ })).toHaveAttribute("href", `${base}/${current}`);

    await page.reload();
    const draftLink = page.getByRole("link", { name: `Fixture Customer Terms · ${draft}` });
    await expect(draftLink).toBeVisible();
    await draftLink.click();
    await expect(page.getByText("Local fixture agreement text.", { exact: false })).toBeVisible();
    await capture(page, "hq-legal-populated", "Legal administration");
    await page.goto("/admin/governance");
    await expect(page.getByRole("heading", { name: "Operating entity" })).toBeVisible();
    await expect(page.getByText("Operating entity details are required before agreements can be scheduled.")).toBeVisible();
    await capture(page, "hq-operational-review", "Operational review");
  } finally {
    await publicContext.close();
    if (owner) {
      await db.query("delete from favored_legal.documents where approved_by=$1", [owner]);
      await admin.auth.admin.deleteUser(owner);
    }
    await db.end();
  }
});
