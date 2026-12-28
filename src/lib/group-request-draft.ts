import { z } from "zod";
import type { ActionState } from "./action-state";

const date = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)]);
export const groupRequestDraft = z.object({
  title: z.string().max(100),
  occasion: z.enum(["wedding","birthday","family","prom","other"]),
  start: date,
  ready: date,
  startOccurrence: z.enum(["first","second"]),
  readyOccurrence: z.enum(["first","second"]),
  location: z.string().max(120),
  guests: z.array(z.object({
    id: z.literal(""),
    name: z.string().max(80),
    service: z.union([z.literal(""),z.uuid()]),
    intake: z.string().max(1000),
    sponsor: z.boolean(),
  })).max(10),
});
export type GroupRequestDraft = z.infer<typeof groupRequestDraft>;
export type GroupRequestDraftState = ActionState & { revision?: number; payload?: GroupRequestDraft };

export const emptyGroupRequest: GroupRequestDraft = {
  title: "", occasion: "wedding", start: "", ready: "", startOccurrence: "first", readyOccurrence: "first", location: "", guests: [],
};
