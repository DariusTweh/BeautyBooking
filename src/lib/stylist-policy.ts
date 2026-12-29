import type { Json } from "./database.types";
import { money } from "./format";

export const policyNumbers = [
  ["deposit_cents","Fixed deposit",999999,true], ["deposit_percent","Deposit percentage",100,false],
  ["deposit_forfeiture_cents","Disclosed maximum deposit forfeiture",999999,true],
  ["cancellation_hours","Cancellation notice (hours)",168,false], ["reschedule_hours","Rescheduling notice (hours)",168,false],
  ["late_minutes","Late arrival grace period (minutes)",120,false],
  ["late_fee_cents","Late arrival fee",2500,true], ["late_cancel_minutes","Late cancellation threshold (minutes)",240,false],
  ["dropoff_hours","Hair or wig drop-off lead time (hours)",168,false], ["minimum_hair_inches","Minimum hair length (inches)",80,false],
  ["rebook_days","Suggested rebooking interval (days)",365,false],
] as const;
export const policyChecks = [
  ["washed_hair","Washed hair"], ["blow_dried","Blow-dried hair"], ["detangled","Detangled hair"],
  ["consultation","Consultation required"], ["reference_photo","Reference photo required"], ["enabled","Send policy-aware reminders"],
] as const;
export const policyText = [
  ["refund_conditions","Deposit refund conditions"], ["reschedule_conditions","Permitted rescheduling changes"],
  ["preparation","Additional preparation"], ["dropoff_instructions","Hair or wig drop-off instructions"],
  ["materials","Required or included materials"], ["guests","Children, companions and guest rules"],
  ["stylist_cancellation","Stylist cancellation procedure"], ["product_restrictions","Product restrictions"],
  ["exceptions","Policy exceptions"],
] as const;

export function policyObject(value: Json | undefined) {
  return value && typeof value==="object" && !Array.isArray(value) ? value : {};
}

export function structuredPolicyLines(policy: ReturnType<typeof policyObject>) {
  return [
    ...policyNumbers.flatMap(([key,label,,currency]) => typeof policy[key]==="number" && !["deposit_cents","deposit_percent","dropoff_hours","cancellation_hours","late_minutes"].includes(key)
      ? [`${label} · ${currency ? money(policy[key]) + " (subject to review)" : policy[key]}`] : []),
    ...policyChecks.flatMap(([key,label])=>key!=="enabled" && key!=="washed_hair" && policy[key]===true ? [label] : []),
    ...policyText.flatMap(([key,label])=>key!=="preparation" && typeof policy[key]==="string" && policy[key] ? [`${label} · ${policy[key]}`] : []),
  ];
}


export function calculatePolicyDeposit(total: number, fixed?: number, percent?: number) {
  const configured = fixed ?? (percent === undefined ? undefined : Math.round(total * percent / 100));
  if (configured === undefined) return total > 5000 && total < 5050 ? total - 50 : Math.min(5000,total);
  const deposit = Math.min(total,configured);
  return total-deposit > 0 && total-deposit < 50 ? total : deposit;
}
