import "server-only";
import { notFound } from "next/navigation";
import { requireIdentity } from "./session";

export type GroupPayment = {
  mode: "organizer" | "guests" | null;
  state: "provisional" | "confirmed" | "review" | "expired" | "cancelled" | "superseded" | null;
  deadline: string | null;
  recoveryUntil: string | null;
  externalAllowed: boolean;
  policy: { version: "legacy_review" | "pilot_24h"; fullRefundBefore: string | null } | null;
  cases: { guest: string | null; outcome: string; status: string; deposit: number; fee: number | null }[];
  fee: number | null;
  feePaid: number | null;
  guests: {
    id: string; name: string; deposit: number; depositPaid: number;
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
