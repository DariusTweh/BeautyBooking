import { site } from "./site.ts";

export function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: site.currency }).format(cents / 100);
}

export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours ? `${hours} hr` : "", remainder ? `${remainder} min` : ""].filter(Boolean).join(" ");
}
