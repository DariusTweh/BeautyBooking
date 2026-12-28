export function requestedAddOnNote(names: string[]) {
  return names.length ? `Requested add-ons for the quote: ${names.join(", ")}` : "";
}
