import { readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

const status = parseEnv(readFileSync(0, "utf8"));
for (const variable of ["API_URL", "DB_URL", "MAILPIT_URL"]) {
  if (!status[variable] || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(status[variable]).hostname)) {
    throw new Error(`Expected a local ${variable} from supabase stack status --env.`);
  }
}
if (!status.PUBLISHABLE_KEY?.startsWith("sb_publishable_")) {
  throw new Error("Local Supabase did not report a publishable key.");
}

let brand = "Beauty Booking";
try {
  brand = parseEnv(readFileSync(".env.local", "utf8")).NEXT_PUBLIC_BRAND_NAME || brand;
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const entries = {
  NEXT_PUBLIC_BRAND_NAME: brand,
  NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
  PASS_A_TEST_DB_URL: status.DB_URL,
  PASS_A_MAILPIT_URL: status.MAILPIT_URL,
};

writeFileSync(".env.local", Object.entries(entries).map(([key, value]) => `${key}=${JSON.stringify(value)}\n`).join(""), { mode: 0o600 });
console.log("Wrote .env.local for the local Supabase stack.");
