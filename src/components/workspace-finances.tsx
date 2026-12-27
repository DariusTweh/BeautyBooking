import { EarningsCard } from "@/components/favored/overview";
import { money } from "@/lib/format";
import { sandboxConfig } from "@/lib/stripe-sandbox/config";
import { loadEarnings } from "@/lib/stripe-sandbox/earnings";

export function WorkspaceFinanceLoading() {
  return <EarningsCard status="Loading payment activity…" />;
}

export async function WorkspaceFinances({ businessId }: { businessId: string }) {
  try {
    const config = sandboxConfig();
    if (!config) return <EarningsCard status="Payment collection is unavailable in this environment." setup />;
    const earnings = await loadEarnings(config, businessId, {});
    if (!earnings.seller) return <EarningsCard status="Set up payments to see earnings and payouts here." setup />;
    const next = earnings.payouts
      .filter(item => (item.status === "pending" || item.status === "in_transit") && item.arrival_at)
      .map(item => item.arrival_at!).sort((first, second) => +first - +second)[0];
    const arrival = next && new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(next);
    const setup = !earnings.seller.active || !!earnings.seller.paused_reason;
    return <EarningsCard metrics={[
      ["Gross service collected", money(earnings.grossService)],
      ["Released funds", money(earnings.available)],
      ["Pending release", money(earnings.pending)],
      ["Next estimated payout", arrival ?? "Unavailable"],
    ]} status={setup ? "Review payment settings to complete verification or resolve payout restrictions." : undefined} setup={setup} />;
  } catch {
    return <EarningsCard status="Payment information is temporarily unavailable." />;
  }
}
