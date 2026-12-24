export function connectionStringWithoutSslOptions(value: string) {
  const url = new URL(value);
  for (const key of ["sslmode", "sslrootcert", "sslcert", "sslkey"]) url.searchParams.delete(key);
  return url.toString();
}
