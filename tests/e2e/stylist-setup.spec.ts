import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { addDays, localDate } from "../../src/lib/booking-format";
import { openWorkspaceMenu, confirmEmail, signIn, signUp } from "./auth";

test("a new stylist can resume and publish through guided setup", async ({ page, browser, request }) => {
  test.setTimeout(90000);
  const suffix = randomUUID().slice(0, 8);
  const email = `stylist-setup-${suffix}@example.test`;
  const name = `Juniper Braiding ${suffix}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/sign-up?intent=stylist");
  await expect(page.getByRole("heading", { name: "Create your stylist account" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Pass-A-local-smoke-only!");
  await page.getByLabel("I am at least 18 years old.").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText("Check your email");
  await page.goto(await confirmEmail(request, email));
  await expect(page).toHaveURL("/pro/setup");
  await page.getByLabel("Where do you work?").selectOption("at_home");
  await page.getByLabel("Primary specialty").selectOption("braiding");
  await page.getByLabel("Business or display name").fill(name);
  await page.getByLabel("City", { exact: true }).fill("Des Moines");
  await page.getByLabel("State or region").fill("IA");
  await page.getByRole("button", { name: "Use America/Chicago" }).click();
  await page.getByRole("button", { name: "Open workspace", exact: true }).click();
  await expect(page).toHaveURL("/pro");
  await expect(page.getByRole("heading", { name: `Welcome, ${name.split(" ")[0]}`, level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()).violations).toEqual([]);
  await page.getByRole("link", { name: "Continue setup" }).click();
  await page.getByRole("link", { name: "Import services" }).click();
  await page.getByLabel("Service CSV").setInputFiles({
    name: "menu.csv", mimeType: "text/csv", buffer: Buffer.from('name,price,duration_minutes\n"Twists, short",95,90'),
  });
  await page.getByRole("button", { name: "Preview services" }).click();
  await page.getByRole("button", { name: "Import 1 service" }).click();
  await expect(page.getByRole("article", { name: "Twists, short" })).toContainText("$95.00");
  await page.getByText("Browse service templates").click();
  await page.getByRole("searchbox", { name: "Search templates" }).fill("knot");
  await page.getByRole("button", { name: "Knotless braids" }).click();
  const quickAdd = page.getByRole("region", { name: "Quick add" });
  await expect(quickAdd.getByRole("textbox", { name: "Service name", exact: true })).toHaveValue("Knotless braids");
  await expect(quickAdd.getByRole("combobox", { name: "Hours", exact: true })).toHaveValue("4");
  await quickAdd.getByRole("textbox", { name: "Total price (USD)" }).fill("180");
  await quickAdd.getByRole("button", { name: "Add service" }).click();
  const service = page.getByRole("article", { name: "Knotless braids", exact: true });
  await expect(service).toContainText("$180.00");
  await service.getByRole("button", { name: "Duplicate" }).click();
  const copy = page.getByRole("article", { name: "Knotless braids (copy)", exact: true });
  await expect(copy).toContainText("Inactive");
  await copy.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Apply to selected" }).click();
  await expect(copy).toContainText("Active");

  await page.getByText("New add-on", { exact: true }).click();
  await page.getByLabel("Add-on name").fill("Curly ends");
  await page.getByLabel("Add-on price (USD)").fill("25");
  const newAddOn = page.getByText("New add-on", { exact: true }).locator("..");
  await newAddOn.getByLabel("Minutes", { exact: true }).selectOption("20");
  await newAddOn.getByRole("button", { name: "Create add-on" }).click();
  const edit = service.getByText("Edit service", { exact: true });
  await edit.click();
  const editor = edit.locator("..");
  await editor.getByText("Attach add-ons").click();
  await editor.getByRole("checkbox", { name: /Curly ends/ }).check();
  await editor.getByRole("button", { name: "Save service" }).click();
  await expect(editor.getByText("Add-ons (1 attached)")).toBeVisible();
  await service.getByText("Add size or length variation", { exact: true }).click();
  await service.getByLabel("Size or length", { exact: true }).fill("Waist length");
  await service.getByRole("button", { name: "Create variation" }).click();
  await expect(page.getByRole("article", { name: "Knotless braids · Waist length" })).toContainText("Inactive");

  await page.getByRole("link", { name: "Resume setup" }).click();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("link", { name: "Set availability" }).click();
  await page.getByRole("checkbox", { name: "Monday open" }).check();
  await page.getByLabel("Monday opens 1").fill("08:00");
  await page.getByRole("button", { name: "Apply to weekdays" }).click();
  await expect(page.getByLabel("Friday opens 1")).toHaveValue("08:00");
  await page.getByText("Copy to other days").click();
  await page.getByRole("group", { name: "Copy schedule hours" }).getByRole("checkbox", { name: "Sunday" }).check();
  await page.getByRole("button", { name: "Copy to selected days" }).click();
  await expect(page.getByLabel("Sunday opens 1")).toHaveValue("08:00");
  await page.getByRole("group", { name: "Monday", exact: true }).getByRole("button", { name: "Add a break" }).click();
  await expect(page.getByLabel("Monday opens 2")).toHaveValue("12:45");
  await page.getByRole("button", { name: "Save weekly hours" }).click();
  await expect(page.getByLabel("Monday opens 2")).toHaveValue("12:45");
  await page.getByText("Block a date range").click();
  const day = addDays(localDate(new Date(), "America/Chicago"), 7);
  await page.getByLabel("First day off").fill(day);
  await page.getByLabel("Last day off").fill(addDays(day, 1));
  await page.getByRole("button", { name: "Block dates" }).click();
  await expect(page.getByText(`${day} · Closed`)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("link", { name: "Resume setup" }).click();
  await page.getByRole("button", { name: "Save and continue" }).click();

  await expect(page.getByRole("heading", { name: "Booking policies" })).toBeVisible();
  const second = await browser.newPage();
  try {
    await signIn(second, email, "stylist");
    await expect(second).toHaveURL("/pro/setup");
    await expect(second.getByRole("heading", { name: "Booking policies" })).toBeVisible();
    await second.getByLabel("Cancellation notice (hours)").selectOption("24");
    await second.getByRole("button", { name: "Save policy draft" }).click();
    await second.getByLabel("I have reviewed the saved draft.").check();
    await second.getByRole("button", { name: "Publish policy" }).click();
    await expect(second.getByRole("heading", { name: "Published policy preview" })).toBeVisible();
    await second.getByText("Appointment hold and Checkout terms", { exact: true }).click();
    await second.getByLabel("Cancellation terms for new quotes").fill("Contact me to reschedule before the appointment.");
    await second.getByLabel("I’ve reviewed the terms my clients will see on new quotes.").check();
    await second.getByRole("button", { name: "Save scheduling settings" }).click();
    await expect(second.getByText("Booking policies saved for new quotes.")).toBeVisible();
    await second.getByRole("button", { name: "Save and continue" }).click();
    await second.getByRole("link", { name: "Preview booking page" }).click();
    await expect(second.getByRole("heading", { name: `Booking with ${name}` })).toBeVisible();
    await expect(second.getByRole("button", { name: "Request appointment" })).toHaveCount(0);
    await second.getByRole("link", { name: "Back to setup" }).click();
    await second.getByRole("button", { name: "Save and continue" }).click();
    await expect(second.getByRole("heading", { name: "Stripe verification" })).toBeVisible();

    await openWorkspaceMenu(second);
    await second.getByRole("link", { name: "Profile settings", exact: true }).click();
    const slug = await second.getByLabel("Booking slug").inputValue();
    expect((await request.get(`/p/${slug}`)).status()).toBe(404);
    await second.getByRole("link", { name: "Continue guided setup" }).click();
    if (process.env.STRIPE_SANDBOX_ENABLED === "true") {
      await expect(second.getByRole("link", { name: "Open Payment settings" })).toBeVisible();
      await expect(second.getByText("Paid checkout requires an eligible account.", { exact: false })).toBeVisible();
    }
    await second.getByRole("button", { name: "Save and continue" }).click();
    await second.getByLabel("Who can book").selectOption("public");
    await second.getByRole("button", { name: "Publish booking page" }).click();
    await expect(second).toHaveURL("/pro");
    const listed = await request.get(`/p/${slug}`);
    expect(listed.status()).toBe(200);
    expect(await listed.text()).toContain("Knotless braids");

    const customer = await browser.newPage();
    try {
      const customerEmail = `stylist-customer-${suffix}@example.test`;
      await signUp(customer, customerEmail);
      await customer.goto(await confirmEmail(request, customerEmail));
      await customer.goto(`/book/${slug}`);
      const bookingDay = addDays(localDate(new Date(), "America/Chicago"), 3);
      const availableDay = new Date(`${bookingDay}T00:00:00Z`).getUTCDay() === 6 ? addDays(bookingDay, 1) : bookingDay;
      await customer.locator("label").filter({ has: customer.getByText("Knotless braids", { exact: true }) }).filter({ has: customer.locator('input[name="service"]') }).click();
      await customer.getByRole("button", { name: /^Continue(?: to .+)?$/i }).click();
      const choice = customer.getByRole("checkbox", { name: /Curly ends/ });
      await expect(choice).toHaveAccessibleName("Curly ends · +$25 · +20 min Priced in your quote");
      await customer.locator("label").filter({ has: choice }).click();
      await expect(choice).toBeChecked();
      await customer.getByRole("button", { name: /^Continue(?: to .+)?$/i }).click();
      await customer.locator(`label:has(input[name=day][value="${availableDay}"])`).click();
      await customer.locator('label:has(input[name="time"])').first().click();
      await customer.getByRole("button", { name: /^Continue(?: to .+)?$/i }).click();
      await customer.getByRole("button", { name: "Request appointment" }).click();
      await expect(customer).toHaveURL(/\/bookings\/[0-9a-f-]+$/);
      await expect(customer.getByRole("heading", { name: "Requested time" })).toBeVisible();
      await expect(customer.getByText("Requested add-ons: Curly ends ($25.00, +20 min)")).toBeVisible();
      await second.goto("/pro/requests?filter=new");
      await second.getByRole("link", { name: /Knotless braids/ }).click();
      await expect(second.getByText("Requested add-ons: Curly ends ($25.00, +20 min)")).toBeVisible();
    } finally {
      await customer.close();
    }

  } finally {
    await second.close();
  }
});
