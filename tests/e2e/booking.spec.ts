import { randomUUID } from "node:crypto";
import { Client } from "pg";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { addDays, localDate } from "../../src/lib/booking-format";
import { confirmEmail, signInCurrentPage, signUp } from "./auth";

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
  await page.getByLabel("Total price (USD)").fill("86.50");
  await page.getByText("Details and advanced options").click();
  await page.getByLabel("Materials within total (USD)").fill("11");
  await page.getByLabel("Buffer after appointment (minutes)").fill("15");
  await page.getByLabel("Add-on (optional)").fill("Curly ends\nHair included on request");
  await page.getByRole("button", { name: "Add service" }).click();
  await expect(page.getByRole("article", { name: "Protective twists" })).toBeVisible();
  await page.goto("/pro/calendar/availability");
  const exceptions = page.getByRole("heading", { name: "Time off and date exceptions" }).locator("..");
  await exceptions.getByText("Change hours for a date").click();
  await exceptions.getByLabel("Exception date").fill(day);
  await exceptions.getByRole("button", { name: "Save date exception" }).click();
  await expect(exceptions.getByText(`${day} · 9:00 AM to 5:00 PM`)).toBeVisible();
  return { slug, businessName, professional, suffix };
}

async function enrollSandboxSeller(slug: string, account: string, delay = "0 days") {
  const connectionString = process.env.PASS_A_TEST_DB_URL;
  if (!connectionString || new URL(connectionString).hostname !== "127.0.0.1") throw new Error("The fixture needs local Supabase.");
  const db = new Client({ connectionString });
  await db.connect();
  try {
    await db.query(`insert into stripe_sandbox.sellers(business_id,account_id,standard_after)
      select id,$2,now()+$3::interval from public.businesses where slug=$1`, [slug, account, delay]);
  } finally { await db.end(); }
}

async function continueStep(page: Page) {
  await page.getByRole("button", { name: /^Continue(?: to .+)?$/i }).click();
}

async function selectDay(page: Page, extras: string[] = []) {
  await continueStep(page);
  await expect(page.locator("legend").filter({ hasText: "Add-ons & options" })).toBeVisible();
  for (const extra of extras) {
    const checkbox = page.getByRole("checkbox", { name: new RegExp(extra) });
    await page.locator("label").filter({ has: checkbox }).click();
    await expect(checkbox).toBeChecked();
  }
  await continueStep(page);
  await page.locator(`label:has(input[name=day][value="${day}"])`).click();
  await expect(page.locator(`input[name=day][value="${day}"]`)).toBeChecked();
}

async function reviewTime(page: Page, time: string) {
  const [clock, period] = time.split(" ");
  const [hour, minute] = clock.split(":");
  const hour24 = (Number(hour) % 12) + (period === "PM" ? 12 : 0);
  const label = `${String(hour24).padStart(2, "0")}:${minute}`;
  await page.locator("label:has(input[name=time])").filter({ hasText: new RegExp(`^${label}$`) }).click();
  await continueStep(page);
  await expect(page.getByRole("heading", { name: "Your details" })).toBeVisible();
}

async function requestAppointment(page: Page, time: string) {
  if (new URL(page.url()).searchParams.get("step") !== "details") await reviewTime(page, time);
  await page.getByLabel("Notes for your professional (optional)").fill("Customer booking notes for a private intake");
  await page.getByRole("button", { name: "Request appointment" }).click();
  await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]+$/);
  await expect(page.getByText("Requested", { exact: true })).toBeVisible();
  return new URL(page.url()).pathname;
}

test("a mobile guest signs in from exact lookup, accepts a quote, reschedules and cancels", async ({ browser, page: owner, request }, info) => {
  test.setTimeout(90000);
  const pro = await makeProfessional(owner, request, "public");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const customer = await context.newPage();
  const errors: string[] = [];
  customer.on("pageerror", (error) => errors.push(error.message));
  customer.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });

  try {
    await customer.goto("/find");
    await customer.getByRole("searchbox", { name: "Professional or business name" }).fill(pro.professional);
    await customer.getByRole("button", { name: "Search", exact: true }).click();
    await customer.getByRole("link", { name: new RegExp(`${pro.professional}.*${pro.businessName}.*Des Moines`) }).click();
    await customer.getByRole("link", { name: /Book with Jamie/ }).click();
    await selectDay(customer, ["Curly ends", "Hair included on request"]);
    const summary = customer.getByRole("complementary", { name: "Your appointment" });
    await expect(summary.getByText(/Curly ends/)).toBeVisible();
    await reviewTime(customer, "10:00 AM UTC");
    await customer.getByRole("button", { name: "Sign in to request" }).click();
    await expect(customer).toHaveURL("/sign-in");
    await signUp(customer, `pass-b-customer-${pro.suffix}@example.test`);
    await customer.goto(await confirmEmail(request, `pass-b-customer-${pro.suffix}@example.test`));
    await expect(customer).toHaveURL(new RegExp(`/book/${pro.slug}.*date=${day}`));
    await expect(summary.getByText(/Hair included on request/)).toBeVisible();
    await expect(summary.getByText("10:00", { exact: true })).toBeVisible();
    await customer.emulateMedia({ contrast: "more", reducedMotion: "reduce" });
    await customer.locator("#preloader").waitFor({ state: "hidden" });
    const audit = await new AxeBuilder({ page: customer }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(audit.violations).toEqual([]);
    const width = await customer.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
    const path = await requestAppointment(customer, "10:00 AM UTC");
    expect(await owner.request.get(path).then((response) => response.status())).toBe(404);

    await owner.goto("/pro/requests?filter=new");
    await owner.getByRole("link", { name: /Protective twists/ }).click();
    await expect(owner).toHaveURL(/\/pro\/appointments\/[0-9a-f-]+$/);
    await expect(owner.getByRole("dialog", { name: "Appointment details" })).toBeVisible();
    await expect(owner.getByText(/Requested add-ons for the quote.*Curly ends, Hair included on request/)).toBeVisible();
    const ownerPath = new URL(owner.url()).pathname;
    await owner.getByLabel("Quoted labor price (USD)").fill("82");
    await owner.getByLabel("Share the saved appointment address after confirmation").check();
    await owner.getByRole("button", { name: "Send quote and hold time" }).click();
    await expect(owner.getByRole("heading", { name: "Quote awaiting acceptance" })).toBeVisible();
    await customer.reload();
    await expect(customer.getByText("$93.00 quoted service price", { exact: false })).toBeVisible();
    await expect(customer.getByText("971 Private Test Address")).toHaveCount(0);
    await customer.getByRole("checkbox", { name: "I accept the appointment terms shown above." }).check();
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
    await customer.getByRole("checkbox", { name: "I accept the appointment terms shown above." }).check();
    await customer.getByRole("button", { name: "Accept alternate time" }).click();
    await expect(appointment.getByText(/11:30 AM UTC/).first()).toBeVisible();

    await owner.goto(`/pro/calendar?date=${day}`);
    const agenda = owner.getByRole("link", { name: /(?:11:30 AM.*Protective twists|Protective twists.*11:30 AM).*Confirmed/ });
    await expect(agenda).toBeVisible();
    await agenda.click();
    await expect(owner.getByRole("dialog", { name: "Appointment details" })).toBeVisible();
    await owner.keyboard.press("Escape");
    await expect(owner).toHaveURL(new RegExp(`/pro/calendar\\?date=${day}`));
    await expect(agenda).toBeFocused();
    await owner.getByRole("link", { name: "Week", exact: true }).click();
    await expect(owner.locator(".fv-timegrid")).toBeVisible();
    await owner.getByRole("link", { name: "Day", exact: true }).click();
    await expect(agenda).toBeVisible();
    await owner.goto("/pro/clients?view=online");
    await owner.getByRole("link", { name: /^Client [A-F0-9]{8}$/ }).click();
    await expect(owner.getByRole("heading", { name: "Booking history" })).toBeVisible();
    const privateClientPath = new URL(owner.url());
    const unavailable = await customer.request.get(privateClientPath.pathname + privateClientPath.search);
    const body = await unavailable.text();
    expect(body).toContain("Page unavailable");
    expect(body).not.toContain("No upcoming appointments");
    expect(body).not.toContain("Invite to book again");

    await customer.goto("/account");
    await expect(customer.getByText(/11:30 AM UTC · Confirmed/)).toBeVisible();
    const emailHistory = customer.getByRole("region", { name: "Appointment email history" });
    await expect(emailHistory.getByRole("link", { name: "confirmation" }).first()).toHaveAttribute("href", path);
    for (const width of [1440, 768, 390]) {
      await customer.setViewportSize({ width, height: 844 });
      expect(await customer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await emailHistory.screenshot({ path: info.outputPath(`appointment-email-history-${width}.png`) });
    }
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
  await expect(owner.getByRole("heading", { name: "Earnings" })).toBeVisible();
  await expect(owner.getByRole("heading", { name: "Transaction history" })).toBeVisible();
  const customerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const customer = await customerContext.newPage();
  try {
    const customerEmail = `pass-sandbox-customer-${pro.suffix}@example.test`;
    await confirmAccount(customer, request, customerEmail);
    await customer.goto(`/book/${pro.slug}`);
    await selectDay(customer);
    const bookingPath = await requestAppointment(customer, "10:00 AM UTC");
    await owner.goto("/pro/requests?filter=new");
    await owner.getByRole("link", { name: /Protective twists/ }).click();
    await owner.getByLabel("Quoted labor price (USD)").fill("82");
    await owner.getByLabel("Quoted materials price (USD)").fill("11");
    await owner.getByRole("button", { name: "Send quote and hold time" }).click();
    await expect(owner.getByRole("heading", { name: "Quote awaiting acceptance" })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Copy deposit payment link" })).toBeVisible();
    expect((await owner.request.get(bookingPath)).status()).toBe(404);
    await customerContext.clearCookies();
    await customer.goto(bookingPath);
    await expect(customer).toHaveURL(`/sign-in?booking=${bookingPath.split("/").at(-1)}`);
    await signInCurrentPage(customer, customerEmail);
    await expect(customer).toHaveURL(bookingPath);
    await customer.goto("/account");
    await customer.getByRole("link", { name: "Pay deposit", exact: true }).click();
    await expect(customer).toHaveURL(`${bookingPath}#payment`);
    await expect(customer.getByRole("heading", { name: "Stripe sandbox payments" })).toBeVisible();
    await expect(customer.getByText("Payment breakdown before confirmation")).toBeVisible();
    const payment = customer.getByRole("region", { name: "Stripe sandbox payments" });
    await expect(payment.locator("dl")).toContainText("Agreed service price$93.00");
    await expect(payment.locator("dl")).toContainText("Service deposit$50.00");
    await expect(payment.locator("dl")).toContainText("Favored booking fee$2.99");
    await expect(payment.locator("dl")).toContainText("Total due now$52.99");
    await expect(payment.locator("dl")).toContainText("Remaining service balance$43.00");
    await expect(payment.getByText("Cancellation and refund terms", { exact: true })).toBeVisible();
    await expect(payment.getByText(/booking fee supports your documented appointment/)).toBeVisible();
    await expect(customer.getByRole("button", { name: "Accept quote and pay deposit" })).toBeVisible();
    for (const width of [360, 390, 768, 1440]) {
      for (const page of [customer, owner]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(page.getByText("Appointment status", { exact: false })).toBeVisible();
        await expect(page.getByText("Payment status", { exact: false }).filter({ hasText: "Deposit due" })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    }
    await expect(owner.getByRole("button", { name: "Accept quote and pay deposit" })).toHaveCount(0);
    await customer.getByRole("button", { name: "Accept quote and pay deposit" }).focus();
    await expect(customer.getByRole("button", { name: "Accept quote and pay deposit" })).toBeFocused();

    // Use only local ledger fixtures to exercise return and expiry without a provider charge.
    const database = process.env.PASS_A_TEST_DB_URL;
    if (!database || new URL(database).hostname !== "127.0.0.1") throw new Error("Local database required.");
    const db = new Client({ connectionString: database });
    await db.connect();
    try {
      const id = bookingPath.split("/").at(-1);
      const { rows: [fixture] } = await db.query(`select r.customer_id, q.id quote, q.expires_at
        from public.booking_requests r join public.booking_quotes q on q.id=r.pending_quote_id where r.id=$1`, [id]);
      const { rows: [attempt] } = await db.query("select stripe_sandbox.prepare_checkout($1,$2,$3,'deposit') as id",
        [fixture.customer_id,id,fixture.quote]);
      await customer.goto(bookingPath);
      await expect(customer.getByText("Checkout started", { exact: true })).toBeVisible();
      await expect(customer.getByRole("button", { name: "Accept quote and pay deposit" })).toBeVisible();
      await customer.goto(bookingPath + "?sandbox=review");
      await expect(customer.getByText("Verifying your payment with Stripe…")).toBeVisible();
      await expect(customer.getByRole("button", { name: "Accept quote and pay deposit" })).toHaveCount(0);
      await db.query("update public.booking_quotes set expires_at=now() where id=$1", [fixture.quote]);
      for (const page of [customer, owner]) {
        await page.reload();
        await expect(page.getByText("Expired", { exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: "Accept quote and pay deposit" })).toHaveCount(0);
      }
      await db.query("update public.booking_quotes set expires_at=$2 where id=$1", [fixture.quote, fixture.expires_at]);
      const suffix = attempt.id.replaceAll("-", "");
      const { rows: [capture] } = await db.query("select stripe_sandbox.apply_capture($1,$2,$3,5299,'usd') result",
        [attempt.id, "pi_Detail" + suffix, "ch_Detail" + suffix]);
      expect(capture.result).toBe("accepted");
      await db.query("update public.bookings set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1", [id]);
      await owner.reload();
      await owner.getByRole("button", { name: "Mark in progress" }).click();
      await owner.getByRole("button", { name: "Mark completed" }).click();
      await expect(owner.getByText("Balance due", { exact: true })).toBeVisible();
      await expect(owner.getByText("Pending release", { exact: true })).toBeVisible();
      await customer.goto(bookingPath);
      await expect(customer.getByText("Balance due", { exact: true })).toBeVisible();
      await expect(customer.getByRole("button", { name: "Open sandbox balance checkout" })).toBeVisible();
    } finally {
      await db.end();
    }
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

test("Stripe test Checkout resumes and reconciles across customer and stylist accounts", async ({ browser, page: owner, request }, info) => {
  const account = process.env.PASS_B_STRIPE_TEST_ACCOUNT;
  test.skip(!account, "Requires a dedicated test account and a Stripe CLI listener forwarding to the local webhook.");
  test.setTimeout(180000);
  const { assertSandboxPlatform, sandboxConfig, stripeClient } = await import("../../src/lib/stripe-sandbox/config");
  const config = sandboxConfig();
  const connectionString = process.env.PASS_A_TEST_DB_URL;
  if (!config || !connectionString || new URL(connectionString).hostname !== "127.0.0.1") throw new Error("Local Stripe sandbox required.");
  const stripe = stripeClient(config);
  await assertSandboxPlatform(stripe, config);
  const sellerBalance = await stripe.balance.retrieve({}, { stripeAccount: account });
  expect(sellerBalance.livemode).toBe(false);
  const pro = await makeProfessional(owner, request, "public");
  await enrollSandboxSeller(pro.slug, account!, "1 day");
  const db = new Client({ connectionString });
  await db.connect();
  const customerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const customer = await customerContext.newPage();
  const email = `pass-sandbox-stripe-${pro.suffix}@example.test`;
  const capture = (page: Page, name: string) => page.screenshot({ path: info.outputPath(name + ".png"), fullPage: true });

  async function openCheckout(name: string) {
    await customer.locator('input[name="sandbox-consent"]').check();
    await customer.getByRole("button", { name, exact: true }).click();
    await expect(customer).toHaveURL(/^https:\/\/checkout\.stripe\.com\//, { timeout: 20000 });
  }

  async function payCheckout() {
    const form = customer.frameLocator('iframe[title="Secure embedded form frame"]');
    const cardOption = form.getByRole("button", { name: "Card", exact: true });
    await expect(cardOption).toBeVisible({ timeout: 20000 });
    if (await cardOption.getAttribute("aria-expanded") !== "true") await cardOption.click();
    await form.getByRole("textbox", { name: "Email", exact: true }).fill(email.replace("@example.test", "@example.com"));
    await form.getByRole("textbox", { name: "Card number", exact: true }).fill("4000000000000077");
    await form.getByRole("textbox", { name: /expiration/i }).fill("1230");
    await form.getByRole("textbox", { name: /security code|cvc/i }).fill("123");
    await form.getByRole("textbox", { name: "Name on card" }).fill("Test Customer");
    await form.getByRole("combobox", { name: "Country", exact: true }).selectOption("US");
    const zip = form.getByRole("textbox", { name: /zip|postal code/i });
    if (await zip.isVisible()) await zip.fill("50309");
    const save = form.getByRole("checkbox", { name: "Save my information for faster checkout" });
    if (await save.isVisible() && await save.isChecked()) {
      await save.press("Space");
      await expect(save).not.toBeChecked();
    }
    await form.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(customer).toHaveURL(/\/bookings\/.*sandbox=review/, { timeout: 30000 });
  }

  async function quoteBooking(time: string) {
    await customer.goto(`/book/${pro.slug}`);
    await selectDay(customer);
    const path = await requestAppointment(customer, time);
    const id = path.split("/").at(-1)!;
    await owner.goto(`/pro/calendar/${id}`);
    await owner.getByLabel("Quoted labor price (USD)").fill("189");
    await owner.getByRole("button", { name: "Send quote and hold time" }).click();
    await expect(owner.getByRole("heading", { name: "Quote awaiting acceptance" })).toBeVisible();
    await customer.goto(path);
    return { path, id };
  }

  try {
    await confirmAccount(customer, request, email);
    const { path, id } = await quoteBooking("10:00 AM UTC");
    await openCheckout("Accept quote and pay deposit");
    const originalCheckout = customer.url();
    // Simulate a closed tab or connection loss before submitting payment.
    await customer.goto(path);
    await expect(customer.getByText("Checkout started", { exact: true })).toBeVisible();
    await openCheckout("Accept quote and pay deposit");
    expect(customer.url()).toBe(originalCheckout);
    await payCheckout();
    await expect(customer.getByText("Deposit paid", { exact: true })).toBeVisible({ timeout: 30000 });
    await customer.reload();
    await expect(customer.getByText("Deposit paid", { exact: true })).toBeVisible();
    await capture(customer, "customer-deposit-paid");
    await owner.reload();
    await expect(owner.getByText("Deposit paid", { exact: true })).toBeVisible();
    await capture(owner, "stylist-deposit-paid");
    await owner.goto("/pro/earnings");
    await expect(owner.getByText("$50.00 separately held until completion")).toBeVisible();
    await capture(owner, "earnings-held");

    await owner.goto(`/pro/calendar/${id}`);
    await owner.getByRole("radio", { name: "11:30 AM UTC", exact: true }).check();
    await owner.getByRole("button", { name: "Offer alternate time" }).click();
    await expect(owner.getByRole("heading", { name: "Alternate time offered" })).toBeVisible();
    await customer.reload();
    await customer.getByRole("checkbox", { name: "I accept the appointment terms shown above." }).check();
    await customer.getByRole("button", { name: "Accept alternate time" }).click();
    await expect(customer.getByRole("heading", { name: "Appointment time" }).locator("..")).toContainText("11:30 AM UTC");
    await expect(customer.getByText("Deposit paid", { exact: true })).toBeVisible();
    await customer.goto("/account");
    await expect(customer.getByText("Deposit paid · $52.99 paid · $150.00 remaining service balance")).toBeVisible();

    // Move only this fixture's scheduled clock into the past so the owner can
    // exercise the ordinary time-gated start and completion controls.
    await db.query("update public.bookings set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=$1", [id]);
    await owner.goto(`/pro/calendar/${id}`);
    await owner.getByRole("button", { name: "Mark in progress" }).click();
    await owner.getByRole("button", { name: "Mark completed" }).click();
    await expect(owner.getByText("Balance due", { exact: true })).toBeVisible();
    await customer.goto(path);
    await openCheckout("Open sandbox balance checkout");
    await payCheckout();
    await expect(customer.getByText("Fully paid", { exact: true })).toBeVisible({ timeout: 30000 });
    await capture(customer, "customer-booking-detail");
    await owner.reload();
    await expect(owner.getByText("Fully paid", { exact: true })).toBeVisible();
    await capture(owner, "stylist-appointment-detail");

    const payments = () => db.query(`select c.id,c.phase,c.gross,ck.session_id
      from stripe_sandbox.charges c join stripe_sandbox.checkouts ck on ck.id=c.checkout_id
      where c.booking_id=$1 order by c.phase desc`, [id]);
    const originalPayments = (await payments()).rows;
    expect(originalPayments.map(({ phase, gross }) => ({ phase, gross }))).toEqual([
      { phase: "deposit", gross: 5299 }, { phase: "balance", gross: 15000 },
    ]);
    const events = await db.query(`select id,kind,object_id,provider_created from stripe_sandbox.inbox
      where kind='checkout.session.completed' and object_id=any($1::text[])`, [originalPayments.map(item => item.session_id)]);
    expect(events.rowCount).toBe(2);
    for (const event of events.rows) {
      const payload = JSON.stringify(await stripe.events.retrieve(event.id));
      const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: config.webhookSecret });
      for (const replay of [1, 2]) {
        expect((await request.post("/api/stripe-sandbox/webhook", { data: payload, headers: { "stripe-signature": signature } })).status(), `Replay ${replay}`).toBe(204);
      }
    }
    expect((await payments()).rows).toEqual(originalPayments);
    const audit = await db.query(`select
      (select count(*)::int from public.booking_events where request_id=$1 and kind='accepted') confirmations,
      (select count(*)::int from platform_ops.notification_outbox where dedupe_key like 'sandbox-payment:%'
        and payload->>'booking_id'=$1::text) payment_notifications`, [id]);
    expect(audit.rows[0]).toEqual({ confirmations: 1, payment_notifications: 4 });
    await owner.goto("/pro/earnings");
    await expect(owner.getByText("$202.99", { exact: true })).toBeVisible();
    await capture(owner, "earnings-payment-state");

    const recovery = await quoteBooking("2:00 PM UTC");
    // Seed the historical state where a scheduling confirmation preceded
    // enforcement of sandbox payment, then recover through the regular UI.
    await db.query("begin");
    try {
      const { rows: [item] } = await db.query("select customer_id,pending_quote_id from public.booking_requests where id=$1", [recovery.id]);
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: item.customer_id })]);
      await db.query("select booking_engine.quote_accept_without_payment_gate($1,$2)", [recovery.id, item.pending_quote_id]);
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
    await customer.reload();
    await openCheckout("Recover sandbox deposit checkout");
    const recoveryCheckout = customer.url();
    await customer.goto(recovery.path);
    await openCheckout("Recover sandbox deposit checkout");
    expect(customer.url()).toBe(recoveryCheckout);
    await payCheckout();
    await expect(customer.getByText("Deposit paid", { exact: true })).toBeVisible({ timeout: 30000 });
    await customer.getByText("Cancel appointment", { exact: true }).click();
    await customer.getByRole("button", { name: "Confirm cancellation" }).click();
    await expect.poll(async () => {
      const { rows } = await db.query("select gross,external_refunded from stripe_sandbox.charges where booking_id=$1", [recovery.id]);
      return rows;
    }, { timeout: 30000 }).toEqual([{ gross: 5299, external_refunded: 5299 }]);
    await customer.reload();
    await expect(customer.getByText("Refunded", { exact: true })).toBeVisible();
    await capture(customer, "customer-refunded");
    await owner.goto(`/pro/calendar/${recovery.id}`);
    await expect(owner.getByText("Refunded", { exact: true })).toBeVisible();
    await info.attach("stripe-booking-ids", { body: JSON.stringify({ completed: id, refunded: recovery.id }), contentType: "application/json" });
  } finally {
    await customerContext.close();
    await db.end();
  }
});

test("a guardian submits private intake and the assigned professional sees the appointment details", async ({ browser, page: owner, request }, info) => {
  test.setTimeout(90000);
  const pro = await makeProfessional(owner, request, "public");
  const connectionString = process.env.PASS_A_TEST_DB_URL;
  if (!connectionString || new URL(connectionString).hostname !== "127.0.0.1") throw new Error("The fixture needs local Supabase.");
  const db = new Client({ connectionString });
  await db.connect();
  try {
    await db.query(`insert into booking_engine.v1_pilot_studios(business_id,entered_by)
      select id,owner_id from public.businesses where slug=$1`, [pro.slug]);
    await db.query(`insert into booking_engine.v1_service_reviews(service_id,business_id,region,status,source_url,scope,
      evidence_reference,reason,expires_at,service_snapshot,reviewed_by)
      select s.id,b.id,b.region,'registration_verified','https://example.test','Synthetic service review',
        'Fixture evidence','Browser test only',now()+interval '7 days',booking_engine.v1_service_scope(s,b),b.owner_id
      from public.services s join public.businesses b on b.id=s.business_id where b.slug=$1`, [pro.slug]);
    await db.query(`insert into trust_ops.verifications(business_id,kind,status)
      select id,'identity','verified' from public.businesses where slug=$1`, [pro.slug]);
  } finally {
    await db.end();
  }
  const context = await browser.newContext();
  try {
    const guardian = await context.newPage();
    await confirmAccount(guardian, request, `pass21-guardian-${pro.suffix}@example.test`);
    await guardian.goto(`/book/${pro.slug}`);
    await selectDay(guardian);
    await reviewTime(guardian, "10:00 AM UTC");
    await expect(guardian.getByRole("radio", { name: "Myself" })).toBeChecked();
    await guardian.getByRole("radio", { name: "A minor under my authorized care" }).check();
    await guardian.getByLabel("First name or appointment name").fill("Fixture child");
    await guardian.getByLabel("Age range").selectOption("6-12");
    await guardian.getByRole("checkbox", { name: /I am an adult and have legal authority/ }).check();
    const capture = async (page: Page, name: string) => {
      for (const width of [1440, 768, 390]) {
        await page.setViewportSize({ width, height: 940 });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.locator("#preloader").waitFor({ state: "hidden" });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.screenshot({ path: info.outputPath(`${name}-${width}.png`), fullPage: true, animations: "disabled" });
      }
    };
    await capture(guardian, "guardian-intake");
    const path = await requestAppointment(guardian, "10:00 AM UTC");
    await expect(guardian.getByText("Fixture child · 6–12", { exact: true })).toBeVisible();
    await capture(guardian, "guardian-appointment");
    await owner.goto(path.replace("/bookings/", "/pro/calendar/"));
    await expect(owner.getByText("Fixture child · 6–12", { exact: true })).toBeVisible();
    await capture(owner, "professional-guardian-appointment");
    expect(await request.get(path, { maxRedirects: 0 }).then(response => response.status())).toBe(307);
  } finally {
    await context.close();
  }
});
