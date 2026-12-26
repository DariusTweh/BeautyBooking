import { createHash } from "node:crypto";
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
