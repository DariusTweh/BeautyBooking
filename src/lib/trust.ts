import "server-only";
import { notFound } from "next/navigation";
import { requireIdentity } from "./session";
import { publicClient } from "./supabase";

export const checkKinds = ["identity", "license", "insurance"] as const;
export const checkLabels = { identity: "Identity", license: "License, registration or exemption", insurance: "Insurance" };
export const caseLabels = {
  safety: "Safety report", service: "Service report", impersonation: "Impersonation report",
  dispute: "Booking dispute", refund: "Refund request", attribution: "Attribution appeal",
};
export type CaseKind = keyof typeof caseLabels;
export type CaseSummary = { id: string; kind: CaseKind; status: string };
export type TimelineItem = { at: string; kind: string; status: string; cents: number | null };
type Check = { status: string; scope: string };
export type TrustProfile = {
  statuses: Partial<Record<typeof checkKinds[number], Check>>;
  reviews: { rating: number; body: string; created_at: string }[];
};
export type BookingTrust = {
  role: "customer" | "stylist";
  canReview: boolean;
  messages: { id: string; author_role: string; body: string; attachment: string | null; created_at: string }[];
  cases: CaseSummary[];
  timeline: TimelineItem[];
};
export type CaseDetail = CaseSummary & {
  outcome: string | null;
  booking: string | null;
  businessName: string;
  canDecide: boolean;
  events: { id: string; actor_role: string; kind: string; body: string; created_at: string }[];
  timeline: TimelineItem[];
  refundable: { id: string; phase: string; remaining: number }[];
};
export type TrustNotice = { event_id: string; topic: "message" | "case"; subject: string; booking_role: "stylist" | "customer" | null; read_at: string | null };
export type ProfessionalTrust = {
  readiness: "not_connected" | "sandbox_ready" | "restricted";
  pauseReason: string | null;
  restrictedCases: CaseSummary[];
  providerRestrictions: { booking: string; reason: string }[];
  checks: (Check & { kind: typeof checkKinds[number] })[];
};
type Queue = {
  cases: (CaseSummary & { business_name: string })[];
  checks: { business_id: string; business_name: string; kind: typeof checkKinds[number]; status: string; scope: string; reference: string }[];
  audit: { id: number; at: string; action: string; subject: string; reason: string }[];
};
type ReadScope = {
  booking: BookingTrust; case: CaseDetail; staff_case: CaseDetail; staff: string[]; queue: Queue;
  notices: TrustNotice[]; professional: ProfessionalTrust; attachment: { type: string; content: string };
};

export async function readTrust<S extends keyof ReadScope>(scope: S, target?: string) {
  const { client } = await requireIdentity();
  const { data, error } = await client.rpc("trust_read", { scope, target });
  if (error?.code === "42501") notFound();
  if (error) throw new Error("Couldn't load trust information.");
  if (!data) notFound();
  return data as unknown as ReadScope[S];
}

export async function publicTrust(slug: string) {
  const { data, error } = await publicClient().rpc("trust_read", { scope: "profile", target: slug });
  if (error) throw new Error("Couldn't load the professional’s trust information.");
  return data as unknown as TrustProfile | null;
}

export const trustLabel = (value: string) => value.replaceAll("_", " ");
export const trustTime = (value: string) => new Date(value).toLocaleString("en-US", {
  timeZone: "UTC", dateStyle: "medium", timeStyle: "short",
}) + " UTC";
