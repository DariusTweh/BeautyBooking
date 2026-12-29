"use client";

import { useId, useState } from "react";
import styles from "./booking-detail.module.css";
import { money } from "@/lib/format";
import { rewardMethods, rewardQuote, type RewardMethod } from "@/lib/reward-pricing";

export function RewardCheckoutPreview({ service, deposit }: { service: number; deposit: number }) {
  const name = useId();
  const [method, setMethod] = useState<RewardMethod | "">("");
  const quote = method ? rewardQuote(service, deposit, method) : null;
  return <fieldset className={styles.rewardPreview}>
    <legend className="font-medium">Welcome reward preview</legend>
    <p className="small">Price preview only. Stripe Checkout uses the standard amount.</p>
    <div className={styles.rewardChoices}>
      <label className="check-label"><input type="radio" name={name} checked={!method} onChange={() => setMethod("")} />Standard price</label>
      {(Object.keys(rewardMethods) as RewardMethod[]).map(key => <label key={key} className="check-label">
        <input type="radio" name={name} checked={method === key} onChange={() => setMethod(key)} />Use $5 reward · {rewardMethods[key].title}
      </label>)}
    </div>
    {quote && <dl className={styles.amounts} aria-live="polite">
      <dt>Service deposit</dt><dd>{money(quote.deposit)}</dd>
      <dt>Favored booking fee</dt><dd>{quote.fee ? money(quote.fee) : "Waived"}</dd>
      <dt>Favored funds</dt><dd>{money(quote.supplement)}</dd>
      <dt>Customer savings</dt><dd>{money(quote.savings)}</dd>
      <dt>Customer total in preview</dt><dd>{money(quote.customer)}</dd>
      <dt>Remaining service balance</dt><dd>{money(quote.remaining)}</dd>
    </dl>}
  </fieldset>;
}
