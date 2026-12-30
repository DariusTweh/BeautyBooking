import "server-only";
import type { OptionGroup } from "./service-templates";
import { notFound } from "next/navigation";
import { requireIdentity } from "./session";

export const occasions = ["wedding","birthday","family","prom","other"] as const;
export const occasionLabels = { wedding: "Wedding", birthday: "Birthday", family: "Family appointment", prom: "Prom", other: "Other event" };
export type GroupStatus = "requested" | "confirmed" | "completed" | "declined" | "cancelled";
export type GroupServiceAddOn = { id: string; name: string; cents: number; minutes: number };
export type GroupService = { id: string; name: string; labor: number; materials: number; duration: number; buffer: number;
  addOns?: GroupServiceAddOn[]; optionGroups?: OptionGroup[]; category?: string | null; size?: string | null; length?: string | null;
  hair?: string | null; preparation?: string | null; requirements?: string | null };
export type GroupReferenceSlot = { guest: string; name: string; reference: string | null; canEdit: boolean };
type ServiceSnapshot = Omit<GroupService, "id">;
export type GroupGuest = {
  id: string; name: string; service: string | null; serviceSnapshot: ServiceSnapshot; requested: boolean;
  cancelRequested: boolean; cancelConfirmed: boolean; intake: string; privateIntake?: string; linked: boolean; invited: boolean;
};
type QuoteItem = { id: string; name: string; service: string; start: string; end: string; duration: number; buffer: number;
  labor: number; materials: number; prep: string };
export type GroupQuote = {
  id: string; version: number; start: string; end: string; occupiedUntil: string; readyBy: string | null;
  expiresAt: string; location: string; terms: string; labor: number; materials: number; total: number;
  protection: number; acquisition: number; items: QuoteItem[];
};
export type GuestQuote = Pick<GroupQuote,"id"|"version"|"start"|"end"|"readyBy"|"location"|"terms"|"items">;
type Common = { id: string; title: string; business: string; timezone: string; status: GroupStatus };
export type GroupDetail = Common & { role: "organizer" | "stylist"; canChange: boolean; holdsExpired: boolean; canCancel: boolean; changesDeclined: boolean; hasRevision: boolean;
  occasion: keyof typeof occasionLabels; revision: number; location: string; start: string; ready: string | null;
  startOccurrence: string; readyOccurrence: string; accepted: GroupQuote | null; offered: GroupQuote | null;
  services: GroupService[]; guests: GroupGuest[];
  history: { id: string; accepted: boolean; agreement: GroupQuote }[];
  activity: { command: string; at: string }[];
};
export type GroupGuestDetail = Common & { role: "guest"; canChange: boolean; accepted: GuestQuote | null; services?: GroupService[];
  guest: { id: string; name: string; intake: string; requested: boolean; cancelRequested: boolean; cancelConfirmed: boolean; service: ServiceSnapshot };
};
export type GroupSummary = Common & { start: string };
type Views = {
  menu: { name: string; timezone: string; services: GroupService[] };
  list: GroupSummary[]; professional: GroupSummary[]; event: GroupDetail | GroupGuestDetail;
};

export async function readGroup<S extends keyof Views>(scope: S, target?: string, privateLink = false) {
  const { client } = await requireIdentity();
  const { data, error } = await client.rpc("group_read", { scope, target, private_link: privateLink });
  if (error?.code === "42501" || !data) notFound();
  if (error) throw new Error("Couldn't load the group booking.");
  const view = data as unknown as Views[S];
  if (scope === "event" && target) {
    const event = view as GroupDetail | GroupGuestDetail;
    if (event.role === "guest" && !event.accepted) {
      const menu = await client.rpc("group_guest_service_menu", {wanted:target});
      if (Array.isArray(menu.data)) return {...event,services:menu.data} as unknown as Views[S];
    }
  }
  return view;
}

export function groupStatus(group: Pick<Common,"status"> & { offered?: GroupQuote | null; holdsExpired?: boolean }) {
  if (group.status === "requested" && group.offered) return "Quote awaiting acceptance";
  if (group.status === "requested" && group.holdsExpired) return "Quote hold expired";
  return { requested:"Requested",confirmed:"Confirmed",completed:"Completed",declined:"Declined",cancelled:"Cancelled" }[group.status];
}
