import { z } from "zod";

export const legalScopes = z.enum([
  "registration", "stylist", "individual", "instant", "group", "guardian",
  "individual-payment", "group-payment", "reward",
]);

export type LegalScope = z.infer<typeof legalScopes>;

export const legalDocuments = {
  "customer-terms": "Customer Terms of Service",
  "independent-stylist-agreement": "Independent Stylist Agreement",
  "privacy-cookies": "Privacy and Cookie Policy",
  "payment-cancellation-refunds": "Payment, Cancellation and Refund Policy",
  "customer-protection": "Customer Protection Policy",
  "stylist-protection": "Stylist Protection Policy",
  "group-guardian-terms": "Group Booking and Guardian Terms",
  "loyalty-rewards": "Loyalty Rewards Terms",
  "community-standards": "Acceptable Use and Community Standards",
  "electronic-communications-content": "Electronic Communications and Content Terms",
} as const;

export const legalVersions = z.array(z.object({
  id: z.uuid(),
  slug: z.string().regex(/^[a-z-]+$/),
  version: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,31}$/),
  title: z.string(),
  summary: z.string(),
  effective_at: z.iso.datetime({ offset: true }),
  current: z.boolean(),
  body: z.string().optional(),
  operating_entity: z.string().nullish(),
}));

export function legalHref(document: { slug: string; version: string }) {
  return `/legal/${document.slug}/${document.version}`;
}

export function effectiveDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(value));
}

export function legalConsent(form: FormData) {
  const versions = z.array(z.uuid()).max(10).safeParse(form.getAll("legal-version"));
  if (!versions.success || new Set(versions.data).size !== versions.data.length ||
      (versions.data.length > 0 && form.get("legal-consent") !== "on")) return null;
  return versions.data;
}
