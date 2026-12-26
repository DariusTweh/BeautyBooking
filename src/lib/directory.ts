import { cache } from "react";
import { notFound } from "next/navigation";
import { publicClient } from "./supabase";
import { slug as slugInput } from "./validation";

export const publicProfile = cache(async (slug: string) => {
  if (!slugInput.safeParse(slug).success) notFound();
  const { data, error } = await publicClient().rpc("public_profile", { profile_slug: slug }).maybeSingle();
  if (error) throw new Error("Couldn't load the profile.");
  if (!data) notFound();
  return data;
});

export async function publicServices(slug: string) {
  const { data, error } = await publicClient().rpc("public_profile_services", { profile_slug: slug });
  if (error) throw new Error("Couldn't load the service menu.");
  return data;
}

export async function findByName(name: string) {
  const { data, error } = await publicClient().rpc("exact_name_lookup", { full_name: name });
  if (error) throw new Error("Couldn't search for that name.");
  return data;
}

export async function publicSalonLocation(slug: string) {
  const { data, error } = await publicClient().rpc("public_salon_location", { profile_slug: slug });
  return error ? null : data;
}

export async function discoverProfessionals(name = "", service = "", location = "") {
  const { data, error } = await publicClient().rpc("search_marketplace_directory", {
    search_name: name, search_service: service, search_location: location,
  });
  if (error) throw new Error("Couldn't load the professional directory.");
  return data;
}
