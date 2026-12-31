import type { Json } from "@/lib/database.types";
import { policyObject } from "@/lib/stylist-policy";

export function WelcomeReward({ data, unavailable }: { data: Json; unavailable: boolean }) {
  const reward = policyObject(data);
  const qualified = typeof reward.count === "number" ? reward.count : 0;

  return <section className="rounded-md bg-subtle p-5 md:p-7">
    <h2 className="text-xl">Favored Rewards</h2>
    {unavailable ? <p>Reward progress is temporarily unavailable.</p> : <>
      <p>{qualified} of 5 qualifying appointments toward a one-time $5 reward.</p>
      <progress className="mt-2 w-full max-w-sm" max={5} value={qualified} aria-label="Qualifying appointments" />
      <p className="mt-2 text-sm text-ink-2">Complete five eligible individual appointments booked through Favored. Deposits and booking fees must be paid through Favored; cash or supported external balance payments still qualify.</p>
      {reward.state === "earned" && <p>You’ve earned $5. Reward redemption is not enabled until Favored’s funding settlement is approved and verified.</p>}
      {reward.state === "reversed" && <p>Progress was adjusted after a payment or booking changed.</p>}
    </>}
  </section>;
}
