const MAX_AGE_SECONDS = 300;
const encoder = new TextEncoder();

type SignatureFailure = "missing_signature_header" | "invalid_timestamp" | "expired_timestamp" | "hmac_mismatch";

export async function stripeSignatureFailure(
  raw: Uint8Array,
  header: string | null,
  secret: string,
  nowSeconds = Date.now() / 1000,
): Promise<SignatureFailure | null> {
  if (!header) return "missing_signature_header";

  const values = header.split(",");
  const timestamp = values.find(value => value.startsWith("t="))?.slice(2) ?? "";
  const seconds = Number(timestamp);
  if (!/^\d+$/.test(timestamp) || !Number.isSafeInteger(seconds) || seconds <= 0) return "invalid_timestamp";
  if (Math.abs(nowSeconds - seconds) > MAX_AGE_SECONDS) return "expired_timestamp";

  const signatures = values
    .filter(value => value.startsWith("v1="))
    .map(value => value.slice(3))
    .filter(value => /^[0-9a-f]{64}$/i.test(value));
  if (signatures.length === 0) return "hmac_mismatch";

  // Stripe uses the entire endpoint signing secret, including its whsec_ prefix.
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"],
  );
  const prefix = encoder.encode(`${timestamp}.`);
  const signed = new Uint8Array(prefix.length + raw.length);
  signed.set(prefix);
  signed.set(raw, prefix.length);

  for (const signature of signatures) {
    const bytes = Uint8Array.from({ length: 32 }, (_, index) =>
      Number.parseInt(signature.slice(index * 2, index * 2 + 2), 16)
    );
    if (await crypto.subtle.verify("HMAC", key, bytes, signed)) return null;
  }
  return "hmac_mismatch";
}
