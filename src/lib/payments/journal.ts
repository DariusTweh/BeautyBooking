export const accounts = [
  "platform_pending", "platform_available", "platform_reserve", "reserve_capital", "service_held",
  "protection_held", "protection_revenue", "processing_cost", "processing_recovery", "commission_revenue",
  "connected_available", "connected_in_transit", "seller_payable", "seller_payout_pending",
  "disputed_principal", "dispute_cost", "platform_service_loss", "platform_payout_cost", "platform_operations",
] as const;

export type Account = typeof accounts[number];
export type Leg = { account: Account; scope: string; cents: number };
export type Entry = { eventId: string; ordinal: number; at: string; kind: string; reference: string; legs: Leg[] };

export function leg(account: Account, scope: string, cents: number): Leg {
  return { account, scope, cents };
}

export class Journal {
  entries: Entry[] = [];
  balances = new Map<string, number>();
  private ordinals = new Map<string, number>();

  balance(account: Account, scope: string) {
    return this.balances.get(`${account}/${scope}`) ?? 0;
  }

  post(eventId: string, at: string, kind: string, reference: string, legs: Leg[]) {
    const nonzero = legs.filter(({ cents }) => cents !== 0);
    if (!nonzero.length) return;
    if (nonzero.length < 2 || nonzero.some(({ cents }) => !Number.isSafeInteger(cents)) ||
        nonzero.reduce((sum, { cents }) => sum + BigInt(cents), 0n) !== 0n) {
      throw new Error(`Unbalanced journal posting for ${kind}.`);
    }
    const ordinal = (this.ordinals.get(eventId) ?? 0) + 1;
    this.ordinals.set(eventId, ordinal);
    for (const { account, scope, cents } of nonzero) {
      const next = this.balance(account, scope) + cents;
      if (!Number.isSafeInteger(next)) throw new Error("Journal balance exceeds the supported cent range.");
      this.balances.set(`${account}/${scope}`, next);
    }
    this.entries.push({ eventId, ordinal, at, kind, reference, legs: nonzero });
  }

  reconciliation() {
    const accountTotals = Object.fromEntries(accounts.map((account) => [account, 0])) as Record<Account, number>;
    const scopes: Record<string, number> = {};
    for (const [key, cents] of this.balances) {
      if (!cents) continue;
      scopes[key] = cents;
      const account = key.split("/")[0] as Account;
      accountTotals[account] += cents;
      if (!Number.isSafeInteger(accountTotals[account])) throw new Error("Journal account total exceeds the supported cent range.");
    }
    const net = Object.values(accountTotals).reduce((sum, cents) => sum + BigInt(cents), 0n);
    if (net !== 0n) throw new Error("Journal trial balance does not reconcile.");
    return { netCents: 0, accountTotals, scopes };
  }
}
