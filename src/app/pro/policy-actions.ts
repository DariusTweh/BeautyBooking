"use server";

import { revalidatePath } from "next/cache";
import { requireIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";
import type { ActionState } from "@/lib/action-state";
import type { Json } from "@/lib/database.types";
import { policyChecks,policyNumbers,policyText } from "@/lib/stylist-policy";

export async function savePolicy(service: string | null, revision: number, publish: boolean, _: ActionState, form: FormData): Promise<ActionState> {
  if (service && !rowId.safeParse(service).success || !Number.isInteger(revision) || revision<0) return { message:"Policy scope is unavailable." };
  const { client } = await requireIdentity();
  if (publish && form.get("approve")!=="on") return {message:"Review and approve the saved draft before publishing."};
  const terms: Record<string,Json> = {};
  if (!publish) {
    for (const [key,label,limit,currency] of policyNumbers) {
      const value = String(form.get(key) ?? "").trim();
      if (!value) continue;

      const match=(currency ? /^([0-9]{1,6})(?:\.([0-9]{1,2}))?$/ : /^([0-9]{1,6})$/).exec(value);
      const amount=match ? currency ? Number(match[1])*100+Number((match[2]??"").padEnd(2,"0")) : Number(match[1]) : 0;
      if (amount<1 || amount>limit) return {message:`Enter a valid value for ${label.toLowerCase()}.`};
      if (key === "cancellation_hours" && ![12, 24, 48, 72, 168].includes(amount)) {
        return { message: "Choose 12, 24, 48, 72 or 168 hours for cancellation notice." };
      }
      terms[key]=amount;
    }
    for (const [key] of policyChecks) {
      const value=form.get(key);
      if (value==="yes" || value==="no") terms[key]=value==="yes";
    }
    for (const [key] of policyText) {
      const value=String(form.get(key)??"").trim();
      if (value) terms[key]=value;
    }
  }
  const {error}=await client.rpc("save_stylist_policy",{service,terms,expected:revision,publish});
  if (error) return {message:error.code==="40001" ? "Reload to see the latest draft." :
    error.code==="22023" ? "Review deposits, grace periods, drop-off settings and any unsupported fees in the saved draft." : "Policy could not be saved."};
  for (const path of ["/pro/setup","/pro/settings/policies","/p/[slug]","/book/[slug]"]) revalidatePath(path,path.includes("[") ? "page" : undefined);
  return {ok:true,message:publish ? "Policy version published for new quotes." : "Saved privately as a draft."};
}
