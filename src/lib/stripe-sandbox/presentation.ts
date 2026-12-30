export function isVerifyingCheckout(
  returnedFromCheckout: boolean,
  isStylist: boolean,
  bookingStatus: string,
  openPhases: readonly string[],
) {
  const phase = bookingStatus === "completed" ? "balance" : "deposit";
  return returnedFromCheckout && !isStylist && openPhases.includes(phase);
}
