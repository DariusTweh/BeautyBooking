"use server";

import { revalidatePath } from "next/cache";
import { requireIdentity } from "@/lib/session";
import { slug } from "@/lib/validation";

export async function toggleFavoriteStylist(profile: string, favorite: boolean) {
  if (!slug.safeParse(profile).success || typeof favorite!=="boolean") return;
  const {client}=await requireIdentity();
  const {error}=await client.rpc("set_favorite_stylist",{profile_slug:profile,favorite});
  if (error) throw new Error("Favorite could not be updated.");
  revalidatePath(`/p/${profile}`);
  revalidatePath("/account");
}

export async function updateVisitFollowups(form: FormData) {
  const {client}=await requireIdentity();
  const {error}=await client.rpc("set_visit_followups",{enabled:form.get("visit-followups")==="on"});
  if (error) throw new Error("Email preferences could not be saved.");
  revalidatePath("/account");
}
