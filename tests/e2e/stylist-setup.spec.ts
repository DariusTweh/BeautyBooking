import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { addDays, localDate } from "../../src/lib/booking-format";
import { confirmEmail, signIn } from "./auth";

test("stylist confirmation opens a private workspace and setup resumes on another device", async ({ page, browser, request }) => {
  test.setTimeout(65000);
  const suffix = randomUUID().slice(0, 8);
  const email = `stylist-setup-${suffix}@example.test`;
  const name = `Juniper Braiding ${suffix}`;
  await page.goto("/");
  await page.getByRole("link", { name: /Open pro workspace/ }).click();
  await expect(page.getByRole("heading", { name: "Create your stylist account" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Pass-A-local-smoke-only!");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText("Check your email");

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const stylist = await mobile.newPage();
    await stylist.goto(await confirmEmail(request, email));
    await expect(stylist).toHaveURL("/pro/setup");
    await expect(stylist.getByRole("heading", { name: "Set up your stylist workspace" })).toBeVisible();
    await stylist.getByLabel("Where do you work?").selectOption("at_home");
    await stylist.getByLabel("Primary specialty").selectOption("braiding");
    await stylist.getByLabel("Business or display name").fill(name);
    await stylist.getByLabel("City", { exact: true }).fill("Des Moines");
    await stylist.getByLabel("State or region").fill("IA");
    await stylist.getByLabel("Time zone").selectOption("America/Chicago");
    await stylist.getByRole("button", { name: "Open workspace" }).click();
    await expect(stylist).toHaveURL("/pro");
    await expect(stylist.getByRole("heading", { name: `Hello, ${name}`, level: 1 })).toBeVisible();
    await stylist.getByRole("link", { name: "My Booking Page", exact: true }).click();
    await expect(stylist.getByText("draft", { exact: true })).toBeVisible();
    await stylist.getByRole("link", { name: "Today", exact: true }).click();
    await expect(stylist.getByRole("link", { name: "Continue setup" })).toHaveAttribute("href", "/pro/services");
    expect(await stylist.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const audit = await new AxeBuilder({ page: stylist }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(audit.violations).toEqual([]);

    await stylist.getByRole("link", { name: "Open calendar" }).click();
    await expect(stylist.getByText("No scheduled appointments")).toBeVisible();
    await stylist.getByRole("link", { name: "More", exact: true }).click();
    await stylist.getByRole("link", { name: "Services", exact: true }).click();
    await stylist.getByLabel("Service template").selectOption("knotless");
    await stylist.getByRole("button", { name: "Apply template" }).click();
    await expect(stylist.getByLabel("Service name")).toHaveValue("Knotless braids");
    await expect(stylist.getByLabel("Duration in minutes")).toHaveValue("240");
    await stylist.getByLabel("Braid length").selectOption("Waist length");
    await stylist.getByLabel("Hair inclusion").selectOption("Hair included");
    await stylist.getByLabel("Add-on (optional)", { exact: true }).fill("Curly ends");
    await stylist.getByLabel("Labor price (USD)").fill("180");
    await stylist.getByRole("button", { name: "Add service" }).click();
    const service = stylist.getByRole("article", { name: "Knotless braids" });
    await service.getByText("Edit service", { exact: true }).click();
    await expect(service.getByLabel("Braid length")).toHaveValue("Waist length");
    await expect(service.getByLabel("Hair inclusion")).toHaveValue("Hair included");
    await expect(service.getByLabel("Add-on (optional)", { exact: true })).toHaveValue("Curly ends");

    await stylist.getByRole("link", { name: "Continue to availability" }).click();
    const day = addDays(localDate(new Date(), "America/Chicago"), 2);
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    const weekly = stylist.locator("section").filter({ has: stylist.getByRole("heading", { name: "Weekly hours" }) });
    await weekly.getByLabel("Day of week").selectOption(String(weekday));
    await weekly.getByLabel("Closes", { exact: true }).fill("10:00");
    await weekly.getByRole("button", { name: "Add weekly hours" }).click();
    await expect(stylist.getByText("The following services don’t fit your recurring hours", { exact: false })).toBeVisible();
    await weekly.getByLabel("Opens").fill("10:00");
    await weekly.getByLabel("Closes", { exact: true }).fill("17:00");
    await weekly.getByRole("button", { name: "Add weekly hours" }).click();
    await expect(stylist.getByText("The following services don’t fit your recurring hours", { exact: false })).toHaveCount(0);
    await stylist.getByLabel("Date to check").fill(day);
    await stylist.getByRole("button", { name: "Check times" }).click();
    await expect(stylist.getByText("Example start times", { exact: true })).toBeVisible();
    await stylist.getByLabel("Cancellation terms for new quotes").fill("Contact me to reschedule before your appointment.");
    await stylist.getByLabel("I’ve reviewed the terms my clients will see on new quotes.").check();
    await stylist.getByRole("button", { name: "Save scheduling settings" }).click();
    await expect(stylist.getByText("Booking policies saved for new quotes.")).toBeVisible();

    await stylist.getByRole("link", { name: "More", exact: true }).click();
    await stylist.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(stylist.getByLabel("Where do you work?")).toHaveValue("at_home");
    await expect(stylist.getByLabel("Primary specialty")).toHaveValue("braiding");
    const slug = await stylist.getByLabel("Booking slug").inputValue();
    expect((await request.get(`/p/${slug}`)).status()).toBe(404);
  } finally {
    await mobile.close();
  }

  await signIn(page, email, "stylist");
  await expect(page).toHaveURL("/pro");
  await expect(page.getByRole("heading", { name: `Hello, ${name}`, level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Services Done" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Availability Done" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Booking policies Done" })).toBeVisible();
  await page.goto("/pro/setup");
  await expect(page).toHaveURL("/pro");
  await expect(page.getByRole("heading", { name: `Hello, ${name}`, level: 1 })).toBeVisible();
});
