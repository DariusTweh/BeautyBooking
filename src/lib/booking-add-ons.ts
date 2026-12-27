import { createHash } from "node:crypto";
import { duration, money } from "./format";
import { quoteAddOnPrefix } from "./service-templates";

export function bookingAddOns(description: string) {
  const names = description.split(" · ")
    .filter(segment => segment.startsWith(quoteAddOnPrefix))
    .map(segment => segment.slice(quoteAddOnPrefix.length).trim())
    .filter(name => name.length > 0 && name.length <= 160 && !/[\r\n]/.test(name));

  return [...new Set(names)].slice(0, 6).map(name => ({
    id: createHash("sha256").update(name).digest("hex").slice(0, 16),
    name,
  }));
}

export function requestedAddOnNote(names: string[]) {
  return names.length ? `Requested add-ons for the quote: ${names.join(", ")}` : "";
}

export function bookingAddOnOptions(description: string, priced: { id: string; name: string; price_cents: number; duration_minutes: number }[]) {
  return [
    ...priced.map(item => ({ id: item.id, name: item.name, detail: `${money(item.price_cents)} · +${duration(item.duration_minutes)}` })),
    ...bookingAddOns(description).map(item => ({ ...item, detail: null })),
  ];
}

export function requestedOptionNote(options: ReturnType<typeof bookingAddOnOptions>) {
  return requestedAddOnNote(options.map(item => item.detail ? `${item.name} (${item.detail})` : item.name));
}
