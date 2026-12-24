import { randomUUID } from "node:crypto";
import { Client } from "pg";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { addDays, localDate } from "../../src/lib/booking-format";
import { confirmEmail, signUp } from "./auth";

const day = addDays(localDate(new Date(), "UTC"), 3);

async function confirmAccount(page: Page, request: APIRequestContext, email: string, location = "/account") {
  await signUp(page, email);
  await page.goto(await confirmEmail(request, email));
  await expect(page).toHaveURL(location);
}

async function makeProfessional(page: Page, request: APIRequestContext, visibility: "public" | "invite_only") {
  const suffix = randomUUID().slice(0, 8);
  const slug = `test-braids-${suffix}`;
  const businessName = `Test Braids ${suffix}`;
  const professional = `Jamie ${suffix}`;
  await confirmAccount(page, request, `pass-b-owner-${suffix}@example.test`);
  await page.goto("/pro/settings");
  await page.getByLabel("Business name", { exact: true }).fill(businessName);
  await page.getByLabel("Professional name", { exact: true }).fill(professional);
  await page.getByLabel("Booking slug").fill(slug);
  await page.getByLabel("City", { exact: true }).fill("Des Moines");
  await page.getByLabel("State or region").fill("IA");
  await page.getByLabel("Time zone", { exact: true }).selectOption("UTC");
  await page.getByLabel("Visibility", { exact: true }).selectOption(visibility);
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByText("Draft created.")).toBeVisible();
  await page.getByLabel("Exact address (optional)").fill("971 Private Test Address");
  await page.getByRole("button", { name: "Save private details" }).click();
  await expect(page.getByText("Private details saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish profile" }).click();
  await expect(page.getByRole("button", { name: "Return to draft" })).toBeVisible();
  await page.goto("/pro/services");
  await page.getByLabel("Service name").fill("Protective twists");
  await page.getByLabel("Labor price (USD)").fill("75.50");
  await page.getByLabel("Materials price (USD)").fill("11");
  await page.getByLabel("Buffer after appointment (minutes)").fill("15");
  await page.getByRole("button", { name: "Add service" }).click();
  await expect(page.getByRole("article", { name: "Protective twists" })).toBeVisible();
  await page.goto("/pro/calendar/availability");
  const exceptions = page.getByRole("heading", { name: "Date exceptions" }).locator("..");
  await exceptions.getByLabel("Exception date").fill(day);
  await exceptions.getByRole("button", { name: "Save date exception" }).click();
  await expect(exceptions.getByText(`${day} · 9:00 AM to 5:00 PM`)).toBeVisible();
  return { slug, businessName, professional, suffix };
}

async function enrollSandboxSeller(slug: string, account: string) {
  const connectionString = process.env.PASS_A_TEST_DB_URL;
  if (!connectionString || new URL(connectionString).hostname !== "127.0.0.1") throw new Error("The fixture needs local Supabase.");
  const db = new Client({ connectionString });
  await db.connect();
  try {
    await db.query(`insert into stripe_sandbox.sellers(business_id,account_id,standard_after)
      select id,$2,now() from public.businesses where slug=$1`, [slug, account]);
  } finally { await db.end(); }
}

async function selectDay(page: Page) {
  await page.getByLabel("Appointment date").fill(day);
  await page.getByRole("button", { name: "Show times" }).click();
  await expect(page).toHaveURL(new RegExp(`date=${day}`));
}

async function requestAppointment(page: Page, time: string) {
  await page.getByRole("radio", { name: time, exact: true }).check();
  await page.getByLabel("Notes for your professional (optional)").fill("Customer booking notes for a private intake");
  await page.getByRole("button", { name: "Request appointment" }).click();
  await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]+$/);
  await expect(page.getByText("Requested", { exact: true })).toBeVisible();
  return new URL(page.url()).pathname;
}

test("a mobile guest signs in from exact lookup, accepts a quote, reschedules and cancels", async ({ browser, page: owner, request }) => {
  test.setTimeout(90000);
  const pro = await makeProfessional(owner, request, "public");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const customer = await context.newPage();
  const errors: string[] = [];
  customer.on("pageerror", (error) => errors.push(error.message));
  customer.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });

  try {
    await customer.goto("/");
    await customer.getByRole("searchbox").fill(pro.professional);
    await customer.getByRole("button", { name: "Search" }).click();
    await customer.getByRole("link", { name: `View profile for ${pro.businessName} in Des Moines` }).click();
    await customer.getByRole("link", { name: "Open booking page" }).click();
    await selectDay(customer);
    await expect(customer.getByRole("region", { name: "Available times" }).getByText("10:00 AM UTC", { exact: true })).toBeVisible();
    await customer.getByRole("button", { name: "Sign in to request" }).click();
    await expect(customer).toHaveURL("/sign-in");
    await signUp(customer, `pass-b-customer-${pro.suffix}@example.test`);
    await customer.goto(await confirmEmail(request, `pass-b-customer-${pro.suffix}@example.test`));
    await expect(customer).toHaveURL(new RegExp(`/book/${pro.slug}.*date=${day}`));

    const audit = await new AxeBuilder({ page: customer }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(audit.violations).toEqual([]);
    const width = await customer.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
    const path = await requestAppointment(customer, "10:00 AM UTC");
    expect(await owner.request.get(path).then((response) => response.status())).toBe(404);

    await owner.goto("/pro/calendar");
    await owner.getByRole("link", { name: "Protective twists", exact: true }).click();
    await expect(owner).toHaveURL(/\/pro\/calendar\/[0-9a-f-]+$/);
    const ownerPath = new URL(owner.url()).pathname;
    await owner.getByLabel("Quoted labor price (USD)").fill("82");
    await owner.getByLabel("Share the saved appointment address after confirmation").check();
    await owner.getByRole("button", { name: "Send quote and hold time" }).click();
    await expect(owner.getByRole("heading", { name: "Quote awaiting acceptance" })).toBeVisible();
    await customer.reload();
    await expect(customer.getByText("$93.00 quoted service price", { exact: false })).toBeVisible();
    await expect(customer.getByText("971 Private Test Address")).toHaveCount(0);
    await customer.getByRole("button", { name: "Accept quote and confirm" }).click();
    await expect(customer.getByText("Confirmed", { exact: true })).toBeVisible();
    await expect(customer.getByText("971 Private Test Address")).toBeVisible();

    await customer.getByLabel("Message", { exact: true }).fill("I’ll arrive with my hair washed.");
    await customer.getByRole("button", { name: "Send message" }).click();
    await expect(customer.getByText("I’ll arrive with my hair washed.")).toBeVisible();

    await owner.goto(ownerPath);
    await expect(owner.getByText("I’ll arrive with my hair washed.")).toBeVisible();
    await expect(owner.getByRole("heading", { name: "Propose a new time" })).toBeVisible();
    await owner.getByRole("radio", { name: "11:30 AM UTC", exact: true }).check();
    await owner.getByRole("button", { name: "Offer alternate time" }).click();
    await expect(owner.getByRole("heading", { name: "Alternate time offered" })).toBeVisible();
    await customer.reload();
    const appointment = customer.getByRole("heading", { name: "Appointment time" }).locator("..");
    await expect(appointment.getByText(/10:00 AM UTC/).first()).toBeVisible();
    await customer.getByRole("button", { name: "Accept alternate time" }).click();
    await expect(appointment.getByText(/11:30 AM UTC/).first()).toBeVisible();

    await owner.goto(`/pro/calendar?date=${day}`);
    await expect(owner.getByRole("heading", { name: "Appointments on selected date" })).toBeVisible();
    await expect(owner.getByText(/11:30 AM UTC · Confirmed/)).toBeVisible();

    await customer.goto("/account");
    await expect(customer.getByText(/11:30 AM UTC · Confirmed/)).toBeVisible();
    await customer.getByRole("link", { name: `Protective twists · ${pro.businessName}` }).click();
    await expect(customer).toHaveURL(path);
    await customer.getByText("Cancel appointment", { exact: true }).click();
    await customer.getByLabel("Reason (optional)").fill("Change of plans");
    await customer.getByRole("button", { name: "Confirm cancellation" }).click();
    await expect(customer.getByText("Cancelled by customer", { exact: true })).toBeVisible();
    await expect(customer.getByText("971 Private Test Address")).toHaveCount(0);
    await expect(customer.getByText("Change of plans")).toBeVisible();
    await customer.getByText("Report an issue", { exact: true }).click();
    await customer.getByLabel("What happened?").fill("I have a scheduling support question.");
    await customer.getByRole("button", { name: "Submit to support" }).click();
    await customer.getByRole("link", { name: "Service report · open" }).click();
    await expect(customer.getByRole("heading", { name: "Service report" })).toBeVisible();
    await expect(customer.getByText("I have a scheduling support question.")).toBeVisible();
    expect(await owner.request.get(customer.url()).then(response=>response.status())).toBe(404);
    expect(await customer.request.get("/admin").then(response=>response.status())).toBe(404);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("hosted-style sandbox payment UI exposes the quote breakdown and checkout entry on mobile", async ({ browser, page: owner, request }) => {
  test.skip(process.env.STRIPE_SANDBOX_ENABLED !== "true", "Run with the local sandbox engine enabled.");
  test.setTimeout(90000);
  const pro = await makeProfessional(owner, request, "public");
  await enrollSandboxSeller(pro.slug, `acct_UI${pro.suffix.replaceAll("-", "")}`);
  await owner.goto("/pro/earnings");
  await expect(owner.getByRole("heading", { name: "Sandbox earnings" })).toBeVisible();
  await expect(owner.getByRole("heading", { name: "Transaction history" })).toBeVisible();
  const customerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const customer = await customerContext.newPage();
  try {
    await confirmAccount(customer, request, `pass-sandbox-customer-${pro.suffix}@example.test`);
    await customer.goto(`/book/${pro.slug}`);
    await selectDay(customer);
    const bookingPath = await requestAppointment(customer, "10:00 AM UTC");
    await owner.goto("/pro/calendar");
    await owner.getByRole("link", { name: "Protective twists", exact: true }).click();
    await owner.getByLabel("Quoted labor price (USD)").fill("82");
    await owner.getByRole("button", { name: "Send quote and hold time" }).click();
    await expect(owner.getByRole("heading", { name: "Quote awaiting acceptance" })).toBeVisible();
    await customer.goto(bookingPath);
    await expect(customer.getByRole("heading", { name: "Stripe sandbox payments" })).toBeVisible();
    await expect(customer.getByText("Payment breakdown before confirmation")).toBeVisible();
    await expect(customer.getByText("Deposit due now", { exact: false })).toBeVisible();
    await expect(customer.getByText("One booking protection fee", { exact: false })).toBeVisible();
    await expect(customer.getByRole("button", { name: "Open sandbox deposit checkout" })).toBeVisible();
    expect(await customer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  } finally {
    await customerContext.close();
  }
});

test("a private invitation survives sign-up, stays outside public lookup and cannot be replayed by another account", async ({ browser, page: owner, request }) => {
  test.setTimeout(90000);
  const pro = await makeProfessional(owner, request, "invite_only");
  await owner.goto("/pro/invites");
  await owner.getByRole("button", { name: "Create invite link" }).click();
  const invite = owner.getByLabel("Private invite path");
  await expect(invite).toBeVisible();
  const path = await invite.inputValue();
  const privatePath = `/book/private/${pro.slug}`;
  expect((await request.get(`/p/${pro.slug}`)).status()).toBe(404);
  expect((await request.get(`/book/${pro.slug}`)).status()).toBe(404);
  expect((await request.get(privatePath)).status()).toBe(404);
  expect((await request.get(path)).headers()["referrer-policy"]).toBe("no-referrer");

  const first = await browser.newContext({ viewport: { width: 320, height: 860 } });
  const second = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const customer = await first.newPage();
    await customer.goto(path);
    await customer.getByRole("button", { name: "Sign in to open invitation" }).click();
    await expect(customer).toHaveURL("/sign-in");
    await confirmAccount(customer, request, `pass-b-invited-${pro.suffix}@example.test`, path);
    await customer.getByRole("button", { name: "Open invitation" }).click();
    await expect(customer).toHaveURL(privatePath);
    await selectDay(customer);
    expect(await customer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const booking = await requestAppointment(customer, "11:00 AM UTC");
    expect((await customer.request.get(`/book/${pro.slug}`)).status()).toBe(404);

    const other = await second.newPage();
    await confirmAccount(other, request, `pass-b-other-${pro.suffix}@example.test`);
    await other.goto(path);
    await other.getByRole("button", { name: "Open invitation" }).click();
    await expect(other.getByText("This invitation is unavailable. Ask your professional for a new link.")).toBeVisible();
    expect((await other.request.get(booking)).status()).toBe(404);
    expect((await other.request.get(privatePath)).status()).toBe(404);

    await owner.reload();
    await owner.getByRole("button", { name: "Revoke invitation" }).click();
    await expect(owner.getByText("Revoked", { exact: true })).toBeVisible();
    expect((await customer.request.get(privatePath)).status()).toBe(404);
    expect((await customer.request.get(booking)).status()).toBe(200);
  } finally {
    await first.close();
    await second.close();
  }
});
