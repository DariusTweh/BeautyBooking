import { z } from "zod";
import { businessInput } from "./validation";

export const workLocationOptions = {
  at_home: "At home",
  salon: "Salon",
  mobile: "Mobile",
} as const;

export const specialtyOptions = {
  braiding: "Braiding",
  hair_styling: "Hair styling",
  nails: "Nails",
  lashes_brows: "Lashes and brows",
  makeup: "Makeup",
  other: "Other",
} as const;

export const stylistClassification = z.object({
  work_location_type: z.enum(Object.keys(workLocationOptions) as (keyof typeof workLocationOptions)[], { error: "Choose where you work." }),
  specialty: z.enum(Object.keys(specialtyOptions) as (keyof typeof specialtyOptions)[], { error: "Choose a specialty." }),
});

export const stylistDraftInput = businessInput.pick({
  name: true,
  city: true,
  region: true,
  timezone: true,
}).extend(stylistClassification.shape);

export function suggestedScheduleZone(city: string, region: string) {
  const location = city.trim().toLowerCase();
  const state = region.trim().toLowerCase();
  if (location === "des moines" && ["ia", "iowa"].includes(state)) return "America/Chicago";
  return null;
}

export type ImportedService = { name: string; cents: number; minutes: number; duplicate?: boolean };
export type ServiceImportState = { message: string; ok?: boolean; preview?: ImportedService[] };
