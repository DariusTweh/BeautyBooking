import type { ZodError } from "zod";

export type ActionState = { message: string; ok?: boolean; fields?: Record<string, string[] | undefined> };

export function invalid(error: ZodError): ActionState {
  return { message: "Check the highlighted fields.", fields: error.flatten().fieldErrors };
}
