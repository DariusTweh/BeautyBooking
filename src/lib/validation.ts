import { z } from "zod";

const requiredText = (name: string, max: number) =>
  z.string().trim().min(1, `Enter ${name}.`).max(max);

export const slug = z.string().trim().min(3).max(64)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single hyphens.");

export const lookup = requiredText("a full name", 100);
export const credentials = z.object({
  email: z.email("Enter a valid email address.").max(254),
  password: z.string().min(1).max(128),
});
export const registration = credentials.extend({
  password: z.string().min(12, "Use at least 12 characters.").max(128),
});

export const businessInput = z.object({
  name: requiredText("a business name", 100),
  professional_name: requiredText("a professional name", 100),
  slug,
  city: requiredText("a city", 80),
  region: requiredText("a state or region", 80),
  timezone: z.string().refine((value) => value === "UTC" || Intl.supportedValuesOf("timeZone").includes(value), "Select a time zone."),
  bio: z.string().trim().max(1200),
  visibility: z.enum(["public", "invite_only", "marketplace_opt_in"]),
});

export const price = z.string().trim()
  .regex(/^\d{1,5}(\.\d{1,2})?$/, "Enter a price from 0.00 to 99999.99 with up to two decimal places.")
  .transform((value) => {
    const [dollars, cents = ""] = value.split(".");
    return Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
  });

export const serviceInput = z.object({
  name: requiredText("a service name", 100),
  description: z.string().trim().max(1200),
  duration_minutes: z.string().regex(/^\d{1,4}$/, "Enter a whole number of minutes.")
    .transform(Number).pipe(z.number().int().min(5).max(1440)),
  buffer_minutes: z.string().regex(/^\d{1,3}$/, "Enter a whole number of minutes.")
    .transform(Number).pipe(z.number().int().min(0).max(180)).prefault("0"),
  labor_cents: price,
  materials_cents: price,
  active: z.enum(["true", "false"]).transform((value) => value === "true"),
  booking_mode: z.enum(["request", "instant"]),
});

export const privateDetailsInput = z.object({ exact_address: z.string().trim().max(300) });
export const rowId = z.uuid();

export function hasAllowedImageSignature(type: string, bytes: Uint8Array) {
  if (type === "image/png") {
    const signature = [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a];
    return signature.every((value, index) => bytes[index] === value);
  }
  if (type === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return false;
}
