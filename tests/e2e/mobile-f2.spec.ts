import { devices, expect, test } from "@playwright/test";

test.use({ ...devices["Pixel 7"] });

test("Android Chrome pilot surfaces remain usable without horizontal overflow", async ({ page }) => {
  await page.goto("/find");
  await expect(page.getByRole("heading", { name: "Find your professional" })).toBeVisible();
  await page.getByRole("searchbox", { name: "Professional or business name" }).fill("desert BRAID studio");
  await page.getByRole("searchbox", { name: "Professional or business name" }).press("Enter");
  await expect(page.getByRole("link", { name: /Mara Vale.*Desert Braid Studio.*Las Vegas/ })).toBeVisible();
  await page.getByRole("link", { name: /Mara Vale.*Desert Braid Studio.*Las Vegas/ }).click();
  await expect(page.getByRole("heading", { name: "Mara Vale", level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
});
