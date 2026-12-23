import { createHmac, timingSafeEqual } from "node:crypto";

export function validResendSignature(raw: string, id: string, timestamp: string, header: string, secret: string) {
  const numeric = Number(timestamp);
  if (!id || !Number.isFinite(numeric) || Math.abs(Date.now() / 1000 - numeric) > 300) return false;
  const encodedSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const key = Buffer.from(encodedSecret, "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${raw}`).digest("base64");
  return header.split(" ").some(item => {
    const value = item.replace(/^v1,/, "");
    const left = Buffer.from(value);
    const right = Buffer.from(expected);
    return left.length === right.length && timingSafeEqual(left, right);
  });
}
