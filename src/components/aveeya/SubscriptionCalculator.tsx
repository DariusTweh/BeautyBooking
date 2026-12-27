"use client";

import { useState } from "react";
import { money } from "@/lib/format";

export function SubscriptionCalculator() {
  const [monthly, setMonthly] = useState("");
  const normalized = monthly.trim();
  const valid = /^(?:\d{1,9}(?:\.\d{0,2})?|\.\d{1,2})$/.test(normalized);
  const annual = valid ? Math.round(Number(normalized) * 100) * 12 : null;
  const invalid = normalized !== "" && annual === null;

  return <div className="flex flex-col gap-5 border border-line bg-canvas p-5 md:p-7">
    <div className="flex flex-col gap-2">
      <label htmlFor="monthly-software-cost" className="font-medium">Current monthly booking software cost</label>
      <div className="flex min-h-12 items-center gap-2 rounded-sm border border-line-strong px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
        <span aria-hidden className="text-ink-2">$</span>
        <input id="monthly-software-cost" type="text" inputMode="decimal" autoComplete="off" maxLength={12}
          placeholder="0.00" value={monthly} onChange={event => setMonthly(event.target.value)}
          aria-describedby="savings-scope monthly-cost-message" aria-invalid={invalid || undefined}
          className="w-full min-w-0 bg-transparent py-2.5 outline-none" />
      </div>
      <p id="monthly-cost-message" aria-live="polite" className="text-sm text-ink-2">
        {invalid ? "Enter a non-negative dollar amount with up to two decimal places." : "Enter your cost in USD."}
      </p>
    </div>
    <dl aria-live="polite" className="divide-y divide-line border-y border-line text-[15px]">
      {[
        ["Current annual subscription", annual === null ? "—" : money(annual)],
        ["Favored annual mandatory subscription", money(0)],
        ["Potential annual subscription savings", annual === null ? "—" : money(annual)],
      ].map(([label, value]) => <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-3 last:font-medium">
        <dt>{label}</dt><dd className="tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <p id="savings-scope" className="text-sm leading-6 text-ink-2">This compares subscription costs only. It excludes payment processing, customer booking fees and optional future services.</p>
  </div>;
}
