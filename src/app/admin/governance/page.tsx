import Link from "next/link";
import { notFound } from "next/navigation";
import { previewReferenceRetention, reviewAccountDeletion, writeGovernance } from "@/app/operational-actions";
import { AveeyaAction, EmptyState, PageHeading, SectionHeading } from "@/components/favored/ui";
import { OperationalAppointment } from "@/components/operational-appointment";
import { OperationalForm } from "@/components/operational-forms";
import { getIdentity } from "@/lib/session";
import { policyObject } from "@/lib/stylist-policy";
import { rowId } from "@/lib/validation";
import "@/components/favored/workspace.css";

export const metadata = { title: "Operational review · Favored HQ", robots: { index: false } };

const entityFields = {
  registered_name: "Registered legal name", legal_form: "Legal entity type", jurisdiction: "Jurisdiction",
  business_address: "Registered business address", registration: "Registration information", legal_email: "Legal email",
  privacy_email: "Privacy email", support_email: "Support email", payment_account_reference: "Payment-provider account reference",
  effective: "Future effective time in ISO 8601",
};

export default async function GovernancePage({ searchParams }: { searchParams: Promise<{ booking?: string; privacy?: string }> }) {
  const { client, userId } = await getIdentity();
  if (!userId) notFound();
  const params = await searchParams;
  const booking = rowId.safeParse(params.booking);
  const privacy = rowId.safeParse(params.privacy);
  const [governance, noShows, selected, privacyReview, appeals] = await Promise.all([
    client.rpc("favored_v1_governance", { command: "read" }),
    client.rpc("favored_v1_appointment", { command: "queue", wanted: "00000000-0000-0000-0000-000000000000" }),
    booking.success ? client.rpc("favored_v1_appointment", { command: "read", wanted: booking.data }) : null,
    privacy.success ? client.rpc("favored_v1_privacy_request", { command: "review", wanted: privacy.data }) : null,
    client.rpc("favored_no_show_appeal", { wanted: "00000000-0000-0000-0000-000000000000", command: "queue" }),
  ]);
  if (governance.error && noShows.error) notFound();
  const view = policyObject(governance.data ?? undefined);
  const entities = Array.isArray(view.entities) ? view.entities.map(policyObject) : [];
  const reviews = Array.isArray(view.services) ? view.services.map(policyObject) : [];
  const queue = Array.isArray(noShows.data) ? noShows.data.map(policyObject) : [];
  const appealQueue = Array.isArray(appeals.data) ? appeals.data.map(policyObject) : [];
  const deletions = Array.isArray(view.deletions) ? view.deletions.map(policyObject) : [];
  const holds = Array.isArray(view.holds) ? view.holds.map(policyObject) : [];
  const deletion = policyObject(privacyReview?.data);
  const retention = policyObject(view.retention);
  const form = (command: string) => writeGovernance.bind(null, command);
  return <div className="fv-group-workflow"><div className="fv-workflow fv-stack">
    <PageHeading title="Operational review" actions={<AveeyaAction href="/admin" variant="secondary">Back to Favored HQ</AveeyaAction>} />
    {view.legal === true && <>
      <section className="fv-card fv-stack">
        <SectionHeading title="Operating entity" />
        {entities.length ? <ul className="fv-unlisted fv-stack">{entities.map(entity => <li key={String(entity.id)} className="fv-record">
          {String(entity.registered_name)} · {String(entity.legal_form)} · {String(entity.jurisdiction)}
          <p>Effective {String(entity.effective_at)}</p>
        </li>)}</ul> : <EmptyState>Operating entity details are required before agreements can be scheduled.</EmptyState>}
        <details><summary>Record an entity version</summary><OperationalForm action={form("entity")} label="Record operating entity">
          <div className="fv-form-grid">{Object.entries(entityFields).map(([key, label]) => <label className="fv-field" key={key}>{label}
            <input name={key} required maxLength={500} /></label>)}</div>
        </OperationalForm></details>
      </section>
      <section className="fv-card fv-stack">
        <SectionHeading title="Retention and legal holds" />
        {holds.map(hold => <OperationalForm key={String(hold.id)} action={form("release-hold")} label="Release hold">
          <p className="break-words">{String(hold.reason)} · {String(hold.booking_id ?? hold.event_id)}</p>
          <input type="hidden" name="id" value={String(hold.id)} />
          <label className="fv-field">Release reason<input name="reason" required /></label>
        </OperationalForm>)}
        <details><summary>Place evidence hold</summary><OperationalForm action={form("hold")} label="Place hold">
          <label className="fv-field">Appointment UUID<input name="booking" /></label>
          <label className="fv-field">Group UUID<input name="group_id" /></label>
          <label className="fv-field">Reason<textarea name="reason" required /></label>
        </OperationalForm></details>
        <details><summary>Configure retention defaults</summary><OperationalForm action={form("retention")} label="Save retention default">
          <label className="fv-field">Record category<select name="category">{Object.entries(retention).map(([category, days]) => (
            <option value={category} key={category}>{category.replaceAll("_", " ")} · {String(days)} days</option>
          ))}</select></label>
          <label className="fv-field">Retention in days<input type="number" name="days" min={1} max={3653} required /></label>
        </OperationalForm></details>
        <OperationalForm action={previewReferenceRetention} label="Preview reference photo retention" />
        <h3>Account deletion requests</h3>
        {deletions.length ? <ul>{deletions.map(item => <li key={String(item.account_id)} className="break-words">
          <Link className="underline" href={`/admin/governance?privacy=${item.account_id}`}>Review {String(item.account_id)}</Link> · {String(item.status)}
        </li>)}</ul> : <EmptyState>No account deletion requests.</EmptyState>}
        {privacy.success && privacyReview?.error && <p>Sign in with multifactor authentication to review the selected request.</p>}
        {privacy.success && deletion.status && <section className="fv-record fv-stack">
          <h4>Selected privacy request</h4>
          {typeof deletion.recovery_until === "string" && <p>Recovery ends {new Date(deletion.recovery_until).toLocaleString("en-US", { timeZone: "UTC" })} UTC.</p>}
          {Object.entries(policyObject(deletion.blockers)).some(([,blocked]) => blocked === true) && <ul>
            {Object.entries(policyObject(deletion.blockers)).filter(([,blocked]) => blocked === true).map(([blocker]) =>
              <li key={blocker}>{blocker.replaceAll("_"," ")}</li>)}
          </ul>}
          {deletion.status === "open" && <OperationalForm action={reviewAccountDeletion.bind(null,privacy.data,"confirm-identity")} label="Confirm reviewed identity and authority">
            <label className="fv-field">Review reason<textarea name="reason" required maxLength={1000} /></label>
          </OperationalForm>}
          {deletion.status === "review" && (deletion.local_minimized_at ? <p>Optional preferences cleared. Account removal remains under review.</p> :
            <OperationalForm action={reviewAccountDeletion.bind(null,privacy.data,"minimize-preferences")} label="Clear optional preferences">
              <label className="fv-field">Review reason<textarea name="reason" required maxLength={1000} /></label>
            </OperationalForm>)}
        </section>}
      </section>
      <section className="fv-card fv-stack">
        <SectionHeading title="Tax determinations" />
        <OperationalForm action={form("tax")} label="Record tax determination">
          <label className="fv-field">Jurisdiction<select name="region"><option value="IA">Iowa</option><option value="MN">Minnesota</option></select></label>
          <label className="fv-field">Service classification<input name="service_key" required /></label>
          {([["service_treatment", "Service tax treatment"], ["fee_treatment", "Favored fee tax treatment"]] as const).map(([key, label]) =>
            <label className="fv-field" key={key}>{label}<select name={key}><option>unresolved</option><option>taxable</option><option>exempt</option></select></label>)}
          <label className="fv-field">Authority and determination<textarea name="determination" required /></label>
        </OperationalForm>
      </section>
    </>}
    {view.verification === true && <section className="fv-card fv-stack">
      <SectionHeading title="Pilot service verification" />
      {reviews.length ? <ul className="fv-stack fv-unlisted">{reviews.map(review => <li key={String(review.id)} className="fv-record">
        {String(review.name)} · {String(review.region)} · {String(review.status).replaceAll("_", " ")}
        <p>{String(review.scope)}</p>
      </li>)}</ul> : <EmptyState>No scoped services reviewed.</EmptyState>}
      <details><summary>Review a service</summary>
        <p>Saving the first review enrolls the studio in the controlled pilot. Any other service requires its own review before booking.</p>
        <OperationalForm action={form("service-review")} label="Record scoped eligibility">
          <label className="fv-field">Service UUID<input name="service" required /></label>
          <label className="fv-field">Decision<select name="status">{["pending", "license_verified", "registration_verified", "exemption_documented", "restricted", "ineligible"].map(status =>
            <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}</select></label>
          <label className="fv-field">Official source URL<input type="url" name="source" required /></label>
          <label className="fv-field">Reviewed scope and venue<textarea name="scope" required /></label>
          <label className="fv-field">Private evidence reference<input name="evidence" required /></label>
          <label className="fv-field">Decision reason<textarea name="reason" required /></label>
          <label className="fv-field">Expiration or recheck time in ISO 8601<input name="expires" /></label>
        </OperationalForm>
      </details>
    </section>}
    {!noShows.error && <section className="fv-card fv-stack">
      <SectionHeading title="No-show reviews" />
      {queue.length ? <ul className="fv-unlisted fv-stack">{queue.map(item => <li key={String(item.booking_id)} className="fv-record">
        <Link href={`/admin/governance?booking=${item.booking_id}`}>Review appointment {String(item.booking_id)}</Link>
        <p>{String(item.state)} · Challenge deadline {String(item.challenge_until)}</p>
      </li>)}</ul> : <EmptyState>No no-show cases waiting for review.</EmptyState>}
      {appealQueue.length > 0 && <ul className="fv-unlisted fv-stack">{appealQueue.map(item => <li key={String(item.booking_id)} className="fv-record">
        <Link href={`/admin/governance?booking=${item.booking_id}`}>Review no-show appeal</Link>
        <p>Appeal submitted {String(item.appealed_at)}</p>
      </li>)}</ul>}
      {booking.success && selected?.data && <OperationalAppointment id={booking.data} data={selected.data} timezone="UTC" />}
    </section>}
  </div></div>;
}
