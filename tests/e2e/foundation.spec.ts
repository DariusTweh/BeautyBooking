import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const password = "Pass-A-local-smoke-only!";

async function confirmEmail(request: APIRequestContext, email: string) {
  const mail = new URL(process.env.PASS_A_MAILPIT_URL || "http://127.0.0.1:54324");
  if (!["127.0.0.1", "localhost", "[::1]"].includes(mail.hostname)) throw new Error("Use the local Mailpit inbox.");
  let id: string | undefined;
  await expect.poll(async () => {
    const response = await request.get(new URL(`/api/v1/search?query=to:${encodeURIComponent(email)}`, mail).href);
    expect(response.ok()).toBe(true);
    const messages: { messages: { ID: string }[] } = await response.json();
    id = messages.messages[0]?.ID;
    return id;
  }, { timeout: 10000 }).toBeTruthy();
  const response = await request.get(new URL(`/api/v1/message/${id}`, mail).href);
  const { HTML }: { HTML: string } = await response.json();
  const confirmation = HTML.match(/href="(http:\/\/127\.0\.0\.1:3000\/auth\/confirm\?token_hash=[^"]+)"/);
  expect(confirmation, "confirmation email has the local app URL").not.toBeNull();
  return confirmation![1];
}

async function signUp(page: Page, email: string) {
  await page.goto("/sign-up");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText("Check your email");
}

async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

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

for (const width of [320, 390, 768, 1440]) {
  test(`signed-out exact search and booking entry at ${width}px`, async ({ page }) => {
    const errors = consoleErrors(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    await noOverflow(page);
    const search = page.getByRole("searchbox", { name: "Professional or business name" });
    await search.fill("desert BRAID studio");
    await search.press("Enter");
    await expect(page.getByRole("heading", { name: "Matching profiles" })).toBeVisible();
    await expect(page.getByText("Sol Arden · Henderson, NV")).toBeVisible();
    await noOverflow(page);
    await page.getByRole("link", { name: "View profile for Desert Braid Studio in Las Vegas" }).click();
    await expect(page.getByRole("heading", { name: "Desert Braid Studio", level: 1 })).toBeVisible();
    await expect(page.getByText("Fictional demo")).toBeVisible();
    await expect(page.getByText("Medium knotless braids")).toBeVisible();
    await expect(page.getByText("Seasonal sample service")).toHaveCount(0);
    await noOverflow(page);
    await page.getByRole("link", { name: "Open booking page" }).click();
    await expect(page.getByRole("heading", { name: "Booking with Mara Vale" })).toBeVisible();
    await expect(page.getByText("Online scheduling is coming later.")).toBeVisible();
    await noOverflow(page);
    expect(errors).toEqual([]);
  });
}

test("public surfaces have accessible names, color contrast and keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, heading] of [
    ["/", "Find your beauty professional."],
    ["/find?name=Mara%20Vale", "Matching profiles"],
    ["/p/desert-braid-studio", "Desert Braid Studio"],
    ["/book/desert-braid-studio", "Booking with Mara Vale"],
    ["/sign-in", "Sign in"],
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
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
  await page.getByRole("link", { name: "Services", exact: true }).click();
  await page.getByLabel("Service name").fill("Cedar twists");
  await page.getByLabel("Labor price (USD)").fill("42.001");
  await page.getByRole("button", { name: "Add service" }).click();
  await expect(page.getByText("Check the highlighted fields.")).toBeVisible();
  await page.getByLabel("Labor price (USD)").fill("95.25");
  await page.getByLabel("Materials price (USD)").fill("15");
  await page.getByLabel("Booking mode").selectOption("instant");
  await page.getByRole("button", { name: "Add service" }).click();
  const service = page.getByRole("article", { name: "Cedar twists" });
  await expect(service).toContainText("$110.25");
  await noOverflow(page);
  await page.getByRole("link", { name: "Profile settings", exact: true }).click();
  await page.getByRole("button", { name: "Publish profile" }).click();
  await expect(page.getByRole("button", { name: "Return to draft" })).toBeVisible();

  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const view = await other.newPage();
    await view.goto(`/find?name=${encodeURIComponent(name)}`);
    await view.getByRole("link", { name: `View profile for ${name} in Las Vegas` }).click();
    await expect(view.getByRole("heading", { name, level: 1 })).toBeVisible();
    await expect(view.getByText("Cedar twists")).toBeVisible();
    await expect(view.getByText("Private test address 971")).toHaveCount(0);
    await view.getByRole("link", { name: "Open booking page" }).click();
    await expect(view.getByRole("heading", { name: `Booking with Ola Rivera ${suffix}` })).toBeVisible();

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

  await page.getByRole("link", { name: "Services", exact: true }).click();
  await service.getByText("Edit service", { exact: true }).click();
  await service.getByLabel("Labor price (USD)").fill("100");
  await service.getByLabel("Status").selectOption("false");
  await service.getByRole("button", { name: "Save service" }).click();
  await expect(service).toContainText("$115.00 · Inactive");
  const response = await request.get(`/p/${slug}`);
  expect(await response.text()).not.toContain("Cedar twists");
  await service.getByText("Delete service", { exact: true }).click();
  await service.getByRole("button", { name: "Confirm deletion" }).click();
  await expect(service).toHaveCount(0);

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
  await page.getByRole("link", { name: "Customer mode" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
  await signIn(page, email);
  await expect(page).toHaveURL("/account");
  await page.getByRole("link", { name: "Switch to professional mode" }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});
