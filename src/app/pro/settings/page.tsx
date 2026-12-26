import type { Metadata } from "next";
import Link from "next/link";
import { BusinessForm, PrivateDetailsForm, PublicationForm, SalonLocationForm } from "@/components/pro-forms";
import { getOwnBusiness, requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Profile settings" };

export default async function Settings() {
  const { client } = await requireIdentity();
  const business = await getOwnBusiness();
  const details = business ? await client.from("business_private_details").select("exact_address").eq("business_id", business.id).maybeSingle() : null;
  if (details?.error) throw new Error("Couldn't load your private details.");
  const location = business?.work_location_type;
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
          <section className="panel stack" id="location-privacy">
            <h2>Location and address privacy</h2>
            <p>Public service area · {business.city}, {business.region}</p>
            {location === "mobile" ? <>
              <p>Use your city and region as your service area. Arrange the customer’s exact appointment location in private booking messages.</p>
              {details?.data?.exact_address && <>
                <p className="muted">An old studio address is still saved privately. It won’t be attached to new mobile quotes.</p>
                {business.status !== "suspended" && <PrivateDetailsForm removeOnly />}
              </>}
            </> : <>
              <p>{location === "at_home"
                ? "Your home address stays private. You can choose to share it with the customer after a booking is confirmed."
                : "Your saved appointment address stays private until you choose to share it with a confirmed customer."}</p>
              {business.status !== "suspended" && <PrivateDetailsForm address={details?.data?.exact_address} />}
              {location === "salon" && business.status !== "suspended" && <>
                <h3>Optional public salon address</h3>
                <p className="muted">Use a commercial salon address you have permission to share. This is separate from your private appointment address.</p>
                <SalonLocationForm address={business.public_salon_address} />
              </>}
            </>}
          </section>
          <section className="panel stack" id="service-eligibility">
            <h2>Service eligibility</h2>
            <p className="muted">Requirements depend on the service and where you provide it. Review your service scope and location before taking bookings. Your specialty and Stripe status do not establish eligibility.</p>
            <Link href="/pro/trust" className="button secondary">Review professional checks</Link>
          </section>
        </>
      )}
    </>
  );
}
