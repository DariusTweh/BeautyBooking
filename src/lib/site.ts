export const site = {
  name: process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Beauty Booking",
  logo: null as string | null,
  currency: "USD",
} as const;
