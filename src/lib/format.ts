import { site } from "./site";

export function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: site.currency }).format(cents / 100);
}

export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (minutes === 0) return "0 min";
  return [hours ? `${hours} hr` : "", remainder ? `${remainder} min` : ""].filter(Boolean).join(" ");
}
