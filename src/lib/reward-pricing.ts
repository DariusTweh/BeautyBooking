export const rewardMethods = {
  full_supplement: { title: "Keep the booking fee", fee: 299, supplement: 500 },
  fee_waiver: { title: "Waive the booking fee", fee: 0, supplement: 201 },
} as const;

export type RewardMethod = keyof typeof rewardMethods;

export function rewardQuote(service: number, deposit: number, method: RewardMethod) {
  if (!Number.isSafeInteger(service) || !Number.isSafeInteger(deposit) || deposit < 251 || deposit > service) return null;
  const { fee, supplement } = rewardMethods[method];
  const customer = deposit + fee - supplement;
  return { service, deposit, fee, supplement, customer, remaining: service - deposit, savings: deposit + 299 - customer };
}
