import { Pool } from "pg";
import type { RuntimeEnv } from "@/lib/runtime-env";

function connectionStringWithoutSslOptions(value: string) {
  const url = new URL(value);
  for (const key of ["sslmode", "sslrootcert", "sslcert", "sslkey"]) url.searchParams.delete(key);
  return url.toString();
}

export function createNotificationPool(env: RuntimeEnv, max: number) {
  if (!env.F1_NOTIFICATION_DATABASE_URL) throw new Error("notification database is not configured");
  const options: ConstructorParameters<typeof Pool>[0] = {
    connectionString: connectionStringWithoutSslOptions(env.F1_NOTIFICATION_DATABASE_URL),
    max,
    connectionTimeoutMillis: 5_000,
  };
  if (env.F1_NOTIFICATION_DATABASE_CA) {
    options.ssl = { ca: env.F1_NOTIFICATION_DATABASE_CA, rejectUnauthorized: true };
  }
  return new Pool(options);
}
