import { z } from "zod";

export const balanceMethods = ["card", "cash", "cash_app", "zelle", "venmo", "other"] as const;
export const balanceMethod = z.enum(balanceMethods);
export const defaultBalanceMethods = ["card", "cash"];
export const balanceMethodLabels = {
  card: "Card through Favored",
  cash: "Cash",
  cash_app: "Cash App (paid externally)",
  zelle: "Zelle (paid externally)",
  venmo: "Venmo (paid externally)",
  other: "Other external payment",
} satisfies Record<(typeof balanceMethods)[number], string>;

export function balanceMethodText(methods: string[]) {
  const labels = methods.flatMap(method => {
    const value = balanceMethod.safeParse(method);
    return value.success ? [balanceMethodLabels[value.data]] : [];
  });
  return new Intl.ListFormat("en-US", { type: "disjunction" }).format(labels);
}

const line = z.object({
  id: z.string(),
  cents: z.number().int(),
  created_at: z.string(),
  state: z.string(),
  case_id: z.string().nullable(),
  responded_at: z.string().nullable(),
});

const invoiceSummary = z.object({
  quote_id: z.string(),
  service_name: z.string(),
  original: z.number().int(),
  methods: z.array(balanceMethod),
  original_methods: z.array(balanceMethod),
  method_proposal: z.object({ id: z.string(), methods: z.array(balanceMethod), created_at: z.string() }).nullable(),
  options: z.array(z.object({ name: z.string(), cents: z.number().int() })),
  deposit: z.number().int(),
  deposit_paid: z.number().int(),
  booking_fee: z.number().int(),
  electronic_paid: z.number().int(),
  external_paid: z.number().int(),
  legacy_external: z.number().int(),
  late_fee: z.number().int(),
  late_state: z.string().nullable(),
  verbal: z.number().int(),
  disputed: z.boolean(),
  disputed_cents: z.number().int(),
  refunds: z.number().int(),
  total: z.number().int(),
  outstanding: z.number().int(),
  overpayment: z.number().int(),
  active: z.boolean(),
  card_checkout_allowed: z.boolean(),
  expected_end: z.string(),
  schedule_conflict: z.boolean(),
  reconciliation: z.boolean(),
  adjustments: z.array(line.extend({
    kind: z.enum(["service", "discount"]),
    description: z.string(),
    reason: z.string(),
    duration_minutes: z.number().int(),
    agreement: z.string(),
    agreed_at: z.string().nullable(),
  })),
  external_payments: z.array(line.extend({
    method: balanceMethod,
    note: z.string(),
    occurred_at: z.string(),
    reverses: z.string().nullable(),
  })),
  electronic_payments: z.array(z.object({
    id: z.string(),
    phase: z.enum(["deposit", "balance"]),
    gross: z.number().int(),
    refunded: z.number().int(),
    disposition: z.string(),
    created_at: z.string(),
  })),
});

export const appointmentInvoice = invoiceSummary.extend({
  revision: z.string(),
  checkout_open: z.boolean(),
  history: z.array(z.object({
    id: z.number(),
    event: z.string(),
    created_at: z.string(),
    invoice: invoiceSummary,
  })),
});
export type AppointmentInvoice = z.infer<typeof appointmentInvoice>;

export const invoiceTotals = z.object({
  balance_electronic: z.number().int(),
  external_reported: z.number().int(),
  outstanding: z.number().int(),
  disputed: z.number().int(),
  pending: z.number().int(),
  refunds: z.number().int(),
});

export const invoiceMetricLabels = {
  balance_electronic: "Stripe-verified balance payments after refunds",
  external_reported: "Reported external payments after reported refunds",
  outstanding: "Outstanding balances",
  disputed: "Disputed charges",
  pending: "Proposed adjustments",
  refunds: "Stripe-verified refunds",
} satisfies Record<keyof z.infer<typeof invoiceTotals>, string>;
