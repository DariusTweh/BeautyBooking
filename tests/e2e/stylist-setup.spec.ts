import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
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
    await expect(stylist.getByRole("heading", { name, level: 1 })).toBeVisible();
    await expect(stylist.getByText("draft", { exact: true })).toBeVisible();
    await expect(stylist.getByRole("link", { name: "Continue setup" })).toHaveAttribute("href", "/pro/services");
    expect(await stylist.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const audit = await new AxeBuilder({ page: stylist }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(audit.violations).toEqual([]);

    await stylist.getByRole("link", { name: "Open calendar" }).click();
    await expect(stylist.getByText("No appointments are scheduled for this date.")).toBeVisible();
    await stylist.getByRole("link", { name: "Services", exact: true }).click();
    await stylist.getByLabel("Service name").fill("Knotless braids");
    await stylist.getByLabel("Labor price (USD)").fill("180");
    await stylist.getByRole("button", { name: "Add service" }).click();
    await expect(stylist.getByRole("article", { name: "Knotless braids" })).toBeVisible();

    await stylist.getByRole("link", { name: "Profile settings", exact: true }).click();
    await expect(stylist.getByLabel("Where do you work?")).toHaveValue("at_home");
    await expect(stylist.getByLabel("Primary specialty")).toHaveValue("braiding");
    const slug = await stylist.getByLabel("Booking slug").inputValue();
    expect((await request.get(`/p/${slug}`)).status()).toBe(404);
  } finally {
    await mobile.close();
  }

  await signIn(page, email, "stylist");
  await expect(page).toHaveURL("/pro");
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Services Done" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue setup" })).toHaveAttribute("href", "/pro/calendar/availability");
  await page.goto("/pro/setup");
  await expect(page).toHaveURL("/pro");
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
});
