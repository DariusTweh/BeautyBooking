import type { Json } from "./database.types";
import { policyObject,structuredPolicyLines } from "./stylist-policy";
import { z } from "zod";

const guidance = z.object({
  preparation: z.string().optional(),
  washed_hair: z.boolean().optional(),
  dropoff_hours: z.number().int().positive().optional(),
  cancellation_hours: z.number().int().positive().optional(),
  late_minutes: z.number().int().positive().optional(),
});

export function guidanceLines(value: unknown) {
  const parsed = guidance.safeParse(value);
  if (!parsed.success) return [];
  const policy = parsed.data;
  return [
    policy.preparation,
    ...structuredPolicyLines(policyObject(value as Json)),
    policy.washed_hair ? "Arrive with washed hair." : undefined,
    policy.dropoff_hours ? `Drop off hair ${policy.dropoff_hours} hours before the appointment.` : undefined,
    policy.cancellation_hours ? `Cancellation cutoff is ${policy.cancellation_hours} hours before the appointment.` : undefined,
    policy.late_minutes ? `Late-arrival window is ${policy.late_minutes} minutes. Contact your stylist if delayed.` : undefined,
  ].filter((line): line is string => !!line);
}
