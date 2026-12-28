import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { openWorkspaceMenu, confirmEmail, signIn, signUp } from "./auth";

function consoleErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

for (const width of [320, 360, 390, 430, 768, 1440]) {
  test(`signed-out exact search and booking entry at ${width}px`, async ({ page }) => {
    const errors = consoleErrors(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const skipLink = page.getByRole("link", { name: "Skip to content" });
    await page.keyboard.press("Tab");
    // WebKit on macOS/iOS can skip links in its keyboard-navigation preference
    // while still exposing them to assistive technology. Ensure the control is
    // focusable in that engine before exercising the same activation path.
    if (!(await skipLink.evaluate(element => element === document.activeElement))) await skipLink.focus();
    await expect(skipLink).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    await noOverflow(page);
    await page.goto("/find");
    const search = page.getByRole("searchbox", { name: "Professional or business name" });
    await search.fill("desert BRAID studio");
    await search.press("Enter");
    await expect(page.getByRole("link", { name: /Mara Vale.*Desert Braid Studio.*Las Vegas/ })).toBeVisible();
    await expect(page.getByText("Desert Braid Studio · Henderson, NV")).toBeVisible();
    await page.getByLabel("City or region").fill("Las Vegas");
    await page.getByLabel("Service", { exact: true }).fill("knotless");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByText("Desert Braid Studio · Henderson, NV")).toHaveCount(0);
    await noOverflow(page);
    await page.getByRole("link", { name: /Mara Vale.*Desert Braid Studio.*Las Vegas/ }).click();
    await expect(page.getByRole("heading", { name: "Mara Vale", level: 1 })).toBeVisible();
    await expect(page.getByText("Demo profile")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Medium knotless braids", exact: true })).toBeVisible();
    await expect(page.getByText("Seasonal sample service")).toHaveCount(0);
    await noOverflow(page);
    await page.getByRole("link", { name: /Book with / }).click();
    await expect(page.getByRole("heading", { name: "Book a visit" })).toBeVisible();
    const next = page.getByRole("button", { name: /^Continue(?: to .+)?$/i });
    await next.click();
    await expect(page.locator("legend").filter({ hasText: "Add-ons & options" })).toBeVisible();
    await next.click();
    await expect(page.getByText("Pick a time", { exact: true })).toBeVisible();
    await page.locator("label:has(input[name=time]:enabled)").first().click();
    await next.click();
    await expect(page.getByRole("heading", { name: "Your details" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in to request" })).toBeVisible();
    await noOverflow(page);
    expect(errors).toEqual([]);
  });
}

test("customer and stylist sign-in are visible on desktop and mobile", async ({ page }) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const access = page.getByRole("navigation", { name: "Account access" });
    await expect(access.getByRole("link", { name: "Customer sign in" })).toBeVisible();
    await expect(access.getByRole("link", { name: "Stylist sign in" })).toBeVisible();
    await access.getByRole("link", { name: "Customer sign in" }).click();
    await expect(page).toHaveURL("/sign-in");
    await access.getByRole("link", { name: "Stylist sign in" }).click();
    await expect(page).toHaveURL("/sign-in?intent=stylist");
    await expect(page.getByRole("heading", { name: "Sign in to your stylist workspace" })).toBeVisible();
    await noOverflow(page);
  }
});

test("public surfaces have accessible names, color contrast and keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, heading] of [
    ["/", /Beauty, booked.*with confidence/s],
    ["/find?name=Mara%20Vale", "Find your professional"],
    ["/p/desert-braid-studio", "Mara Vale"],
    ["/book/desert-braid-studio", "Book a visit"],
    ["/sign-in", "Sign in"],
  ] as const) {
    await page.emulateMedia({ contrast: "more", reducedMotion: "reduce" });
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await page.locator("#preloader").waitFor({ state: "hidden" });
    const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(audit.violations, path).toEqual([]);
  }
});

test("private links, partial names and signed-out workspaces stay unavailable", async ({ page, request }) => {
  for (const slug of ["private-texture-room", "quiet-comb-studio", "linen-mirror-studio", "missing-profile"]) {
    for (const entry of ["/p", "/book"]) {
      const response = await request.get(`${entry}/${slug}`);
      expect(response.status(), `${entry}/${slug}`).toBe(404);
      expect(await response.text()).toContain("Page unavailable");
    }
  }
  await page.goto("/find?name=Desert");
  await expect(page.getByRole("heading", { name: "No matching profiles" })).toBeVisible();
  for (const path of ["/account", "/pro", "/pro/services", "/pro/settings"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/sign-in");
  }
  expect((await request.get("/admin")).status()).toBe(404);
});

test("a real email-confirmed account creates, publishes and manages its own menu at 390px", async ({ page, browser, request }) => {
  test.setTimeout(65000);
  const errors = consoleErrors(page);
  const suffix = randomUUID().slice(0, 8);
  const email = `pass-a-${suffix}@example.test`;
  const name = `Cedar Studio ${suffix}`;
  const slug = `cedar-studio-${suffix}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(page, email);
  await signIn(page, email);
  await expect(page.getByRole("status")).toContainText("Confirm your email before signing in.");
  await page.goto(await confirmEmail(request, email));
  await expect(page).toHaveURL("/account");
  await expect(page.getByText(email)).toBeVisible();
  await page.getByRole("link", { name: "Switch to professional mode" }).click();
  await expect(page.getByRole("heading", { name: "Create your booking profile" })).toBeVisible();
  await page.getByRole("link", { name: "Set up profile" }).click();
  await noOverflow(page);

  await page.getByLabel("Business name", { exact: true }).fill(name);
  await page.getByLabel("Professional name", { exact: true }).fill(`Ola Rivera ${suffix}`);
  await page.getByLabel("Booking slug").fill("desert-braid-studio");
  await page.getByLabel("City", { exact: true }).fill("Las Vegas");
  await page.getByLabel("State or region").fill("NV");
  await page.getByLabel("Visibility", { exact: true }).selectOption("public");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByText("That booking slug is already in use.")).toBeVisible();
  await expect(page.getByLabel("Business name", { exact: true })).toHaveValue(name);
  await page.getByLabel("Booking slug").fill(slug);
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByText("Draft created.")).toBeVisible();
  expect((await request.get(`/p/${slug}`)).status()).toBe(404);

  await page.getByLabel("Exact address (optional)").fill("Private test address 971");
  await page.getByRole("button", { name: "Save private details" }).click();
  await expect(page.getByText("Private details saved.")).toBeVisible();
  await openWorkspaceMenu(page);
  await page.getByRole("link", { name: "Services", exact: true }).click();
  await page.getByLabel("Service name").fill("Cedar twists");
  await page.getByLabel("Total price (USD)").fill("42.001");
  await page.getByRole("button", { name: "Add service" }).click();
  await expect(page.getByText("Enter a total price, valid materials cost and duration.")).toBeVisible();
  await page.getByLabel("Total price (USD)").fill("110.25");
  await page.getByText("Details and advanced options").click();
  await page.getByLabel("Materials within total (USD)").fill("15");
  await page.getByLabel("Booking mode").selectOption("instant");
  await page.getByRole("button", { name: "Add service" }).click();
  const service = page.getByRole("article", { name: "Cedar twists" });
  await expect(service).toContainText("$110.25");
  await noOverflow(page);
  await openWorkspaceMenu(page);
  await page.getByRole("link", { name: "Profile settings", exact: true }).click();
  await page.getByRole("button", { name: "Publish profile" }).click();
  await expect(page.getByRole("button", { name: "Return to draft" })).toBeVisible();

  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const view = await other.newPage();
    await view.goto(`/find?name=${encodeURIComponent(name)}`);
    await view.getByRole("link", { name: new RegExp(`${name}.*Las Vegas`) }).click();
    await expect(view.getByRole("heading", { name: `Ola Rivera ${suffix}`, level: 1 })).toBeVisible();
    await expect(view.getByText("Cedar twists")).toBeVisible();
    await expect(view.getByText("Private test address 971")).toHaveCount(0);
    await view.getByRole("link", { name: /Book with / }).click();
    await expect(view.getByRole("heading", { name: "Book a visit" })).toBeVisible();
    await expect(view.getByRole("complementary", { name: "Your appointment" }).getByText(`Ola Rivera ${suffix}`)).toBeVisible();

    const otherEmail = `pass-a-other-${suffix}@example.test`;
    await signUp(view, otherEmail);
    await view.goto(await confirmEmail(request, otherEmail));
    await expect(view.getByText(otherEmail)).toBeVisible();
    await view.goto("/pro/settings");
    await expect(view.getByRole("heading", { name: "Start a draft" })).toBeVisible();
    await expect(view.getByLabel("Business name", { exact: true })).toHaveValue("");
    await expect(view.getByLabel("Exact address (optional)")).toHaveCount(0);
  } finally {
    await other.close();
  }

  await openWorkspaceMenu(page);
  await page.getByRole("link", { name: "Services", exact: true }).click();
  const openEditor = service.getByText("Edit service", { exact: true });
  await openEditor.click();
  const editor = openEditor.locator("..");
  await editor.getByRole("textbox", { name: "Total price (USD)" }).fill("115");
  await editor.getByText("Details and advanced options").click();
  await editor.getByLabel("Status").selectOption("false");
  await editor.getByRole("button", { name: "Save service" }).click();
  await expect(service).toContainText("$115.00 · 1 hr · Inactive");
  const response = await request.get(`/p/${slug}`);
  expect(await response.text()).not.toContain("Cedar twists");
  await service.getByText("Delete service", { exact: true }).click();
  await service.getByRole("button", { name: "Confirm deletion" }).click();
  await expect(service).toHaveCount(0);

  await openWorkspaceMenu(page);
  await page.getByRole("link", { name: "Profile settings", exact: true }).click();
  await expect(page.getByLabel("Exact address (optional)")).toHaveValue("Private test address 971");
  const settingsAudit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(settingsAudit.violations).toEqual([]);
  for (const width of [320, 768, 1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await noOverflow(page);
  }
  await page.getByLabel("Visibility", { exact: true }).selectOption("invite_only");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  expect((await request.get(`/book/${slug}`)).status()).toBe(404);
  await openWorkspaceMenu(page);
  await page.getByRole("link", { name: "Customer account" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
  await signIn(page, email);
  await expect(page).toHaveURL("/account");
  await page.getByRole("link", { name: "Switch to professional mode" }).click();
  await expect(page.getByRole("heading", { name: "Welcome, Ola", level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});
