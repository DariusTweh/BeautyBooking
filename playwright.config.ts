import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const app = new URL(process.env.PASS_A_APP_ORIGIN ?? "http://127.0.0.1:3000");
if (app.protocol !== "http:" || app.hostname !== "127.0.0.1" || !app.port) {
  throw new Error("Browser tests require a loopback app URL with an explicit port.");
}
const baseURL = app.origin;

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    actionTimeout: 10000,
    channel: process.env.PASS_A_BROWSER_CHANNEL || undefined,
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npm run start -- --hostname 127.0.0.1 --port ${app.port}`,
    url: baseURL,
    reuseExistingServer: process.env.PASS_A_REUSE_SERVER === "true",
    timeout: 30000,
  },
});
