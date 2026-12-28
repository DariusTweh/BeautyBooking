import "server-only";
import { notFound } from "next/navigation";
import { requireIdentity } from "./session";

export type GroupPayment = {
  mode: "organizer" | "guests" | null;
  state: "provisional" | "confirmed" | "review" | "expired" | "cancelled" | "superseded" | null;
  deadline: string | null;
  recoveryUntil: string | null;
  externalAllowed: boolean;
  direct?: boolean;
  quoteId?: string;
  receipts?: { amount: number; phase: "deposit" | "balance"; url: string | null; refunded: number;
    refundStatus?: "requested" | "awaiting_funding" | "submitted" | "pending" | "succeeded" | "review" | null }[];
  policy: { version: "legacy_review" | "pilot_24h"; fullRefundBefore: string | null } | null;
  cases: { guest: string | null; outcome: string; status: string; deposit: number; fee: number | null }[];
  fee: number | null;
  feePaid: number | null;
  guests: {
    id: string; name: string; deposit: number; depositPaid: number;
    bookingFee?: number; bookingFeePaid?: number; accepted?: boolean; mayAttest?: boolean; mayAccept?: boolean; authority?: string | null;
    balance: number; balancePaid: number; externalPaid: number; externalStatus: "reported" | "confirmed" | "contested" | null;
    dueAt: string | null; completed: boolean; covered: boolean;
  }[];
};

export async function readGroupPayment(id: string): Promise<GroupPayment> {
  const { client } = await requireIdentity();
  const { data, error } = await client.rpc("group_payment_read", { wanted: id });
  if (error || !data) notFound();
  return data as GroupPayment;
}
