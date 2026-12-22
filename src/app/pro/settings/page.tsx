import type { Metadata } from "next";
import { BusinessForm, PrivateDetailsForm, PublicationForm } from "@/components/pro-forms";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Profile settings" };

export default async function Settings() {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  const details = business ? await client.from("business_private_details").select("exact_address").eq("business_id", business.id).maybeSingle() : null;
  if (details?.error) throw new Error("Couldn't load your private details.");
  const timezones = [...new Set(["UTC", ...(business ? [business.timezone] : []), ...Intl.supportedValuesOf("timeZone")])].sort();

  return (
    <>
      <h1>Profile settings</h1>
      <section className="panel stack">
        <h2>{business ? "Business details" : "Start a draft"}</h2>
        {business?.status === "suspended"
          ? <p>This profile is suspended. Public access and profile edits are unavailable.</p>
          : <BusinessForm business={business} timezones={timezones} />}
      </section>
      {business && (
        <>
          <section className="panel stack">
            <h2>Publication</h2>
            <p>Status <strong className="status">{business.status}</strong></p>
            {business.status !== "suspended" && <PublicationForm published={business.status === "published"} />}
          </section>
          <section className="panel stack">
            <h2>Private details</h2>
            <p className="muted">Only you can view this address through the app. Your public profile displays the city and region above.</p>
            <PrivateDetailsForm address={details?.data?.exact_address} />
          </section>
        </>
      )}
    </>
  );
}
