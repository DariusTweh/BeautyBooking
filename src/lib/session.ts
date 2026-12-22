import { cache } from "react";
import { redirect } from "next/navigation";
import { sessionClient } from "./supabase";

export const getIdentity = cache(async () => {
  const client = await sessionClient();
  const { data } = await client.auth.getClaims();
  return { client, userId: data?.claims.sub, email: data?.claims.email };
});

export async function requireIdentity() {
  const { client, userId, email } = await getIdentity();
  if (!userId) redirect("/sign-in");
  return { client, userId, email };
}

export const getOwnBusiness = cache(async () => {
  const { client, userId } = await requireIdentity();
  const { data, error } = await client.from("businesses").select("*").eq("owner_id", userId).maybeSingle();
  if (error) throw new Error("Couldn't load your business.");
  return data;
});
