import { expect, type APIRequestContext, type Page } from "@playwright/test";

const password = "Pass-A-local-smoke-only!";

export async function confirmEmail(request: APIRequestContext, email: string) {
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
  const path = new URL(confirmation![1]);
  return new URL(path.pathname + path.search, process.env.PASS_A_APP_ORIGIN ?? path.origin).href;
}

export async function signUp(page: Page, email: string) {
  await page.goto("/sign-up");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByLabel("I am at least 18 years old.").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText("Check your email");
}

export async function signIn(page: Page, email: string, intent?: "stylist") {
  await page.goto(intent === "stylist" ? "/sign-in?intent=stylist" : "/sign-in");
  await signInCurrentPage(page, email);
}

export async function signInCurrentPage(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
export async function openWorkspaceMenu(page: Page) {
  const trigger = page.getByRole("button", { name: "Open workspace menu" });
  if (await trigger.isVisible()) await trigger.click();
}
