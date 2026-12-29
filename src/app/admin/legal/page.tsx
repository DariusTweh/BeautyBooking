import { notFound } from "next/navigation";
import { AveeyaAction, EmptyState, PageHeading, SectionHeading } from "@/components/favored/ui";
import { getIdentity } from "@/lib/session";
import { legalDocuments } from "@/lib/legal";
import { policyObject } from "@/lib/stylist-policy";
import type { Json } from "@/lib/database.types";
import { rowId } from "@/lib/validation";
import { AcceptanceLookup, LegalForm } from "./forms";
import "@/components/favored/workspace.css";

export const metadata = { title: "Legal administration · Favored HQ", robots: { index: false } };

const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

function publicationStatus(effective: Json | undefined, approved: Json | undefined) {
  if (typeof effective === "string") {
    const starts = new Date(effective);
    return `${starts.getTime() > Date.now() ? "Scheduled for" : "Effective from"} ${dateTime.format(starts)} UTC`;
  }
  return approved ? "Approved · Unscheduled" : "Draft · Pending owner approval";
}

export default async function LegalAdministration({ searchParams }: { searchParams: Promise<{ version?: string }> }) {
  const { client, userId } = await getIdentity();
  if (!userId) notFound();
  const { data, error } = await client.rpc("favored_legal_staff", { command: "overview" });
  if (error?.code === "42501") notFound();
  const overview = policyObject(data ?? undefined);
  const owner = overview.owner === true;
  const cases = Array.isArray(overview.cases) ? overview.cases.map(policyObject) : [];
  const entries = Array.isArray(overview.documents) ? overview.documents.map(policyObject) : [];
  const audit = Array.isArray(overview.audit) ? overview.audit.map(policyObject) : [];
  const selection = rowId.safeParse((await searchParams).version);
  const review = owner && selection.success ? await client.rpc("favored_legal_staff", {
    command: "review", payload: { id: selection.data },
  }) : null;
  const selected = policyObject(review?.data ?? undefined);
  const id = typeof selected.id === "string" ? selected.id : null;
  const effective = typeof selected.effective_at === "string" ? selected.effective_at : null;
  return <div className="fv-group-workflow"><div className="fv-workflow fv-stack">
    <PageHeading title="Legal administration" actions={<AveeyaAction href="/admin" variant="secondary">Back to Favored HQ</AveeyaAction>} />
    {error ? <EmptyState>Legal administration is temporarily unavailable.</EmptyState> : <>
      {owner && <>
        <section className="fv-card fv-stack">
          <SectionHeading title="Agreement versions" />
          {entries.length ? <ul className="fv-unlisted fv-stack">{entries.map(entry => <li className="fv-record" key={String(entry.id)}>
            <AveeyaAction href={`/admin/legal?version=${String(entry.id)}#version-review`} variant="link">
              {String(entry.title)} · {String(entry.version)}
            </AveeyaAction>
            <p>{publicationStatus(entry.effective_at, entry.approved_at)}</p>
          </li>)}</ul> : <EmptyState>No agreement versions in HQ.</EmptyState>}
          <details>
            <summary>Add a draft version</summary>
            <LegalForm operation="draft" label="Save draft">
              <label className="fv-field">Agreement<select name="slug">{Object.entries(legalDocuments).map(([slug, title]) =>
                <option key={slug} value={slug}>{title}</option>)}</select></label>
              <label className="fv-field">Version<input name="version" required maxLength={32} /></label>
              <label className="fv-field">Title<input name="title" required maxLength={120} /></label>
              <label className="fv-field">Plain-language summary<textarea name="summary" required maxLength={500} /></label>
              <label className="fv-field">Agreement text<textarea name="body" required rows={12} maxLength={40000} /></label>
            </LegalForm>
          </details>
        </section>
        {id && <section className="fv-card fv-stack" id="version-review">
          <SectionHeading title={String(selected.title)} />
          <p>Version {String(selected.version)} · {publicationStatus(effective, selected.approved_at)}</p>
          <p>{String(selected.summary)}</p>
          <p className="whitespace-pre-wrap break-words">{String(selected.body)}</p>
          {!selected.approved_at && <LegalForm operation="approve" label="Approve reviewed version">
            <input type="hidden" name="id" value={id} />
            <label className="fv-check"><input type="checkbox" name="confirm" value="yes" required />I approve this exact text and have resolved the draft decisions.</label>
          </LegalForm>}
          {selected.approved_at && !effective && <LegalForm operation="schedule" label="Schedule publication">
            <input type="hidden" name="id" value={id} />
            <label className="fv-field">Future effective date and time in ISO 8601
              <input name="effective" required placeholder="2027-01-15T16:00:00Z" />
            </label>
            <label className="fv-check"><input type="checkbox" name="material" value="true" />Require prospective reacceptance for a material change.</label>
          </LegalForm>}
          {effective && Date.parse(effective) > Date.now() && <LegalForm operation="unschedule" label="Withdraw scheduled publication">
            <input type="hidden" name="id" value={id} />
          </LegalForm>}
        </section>}
        <section className="fv-card fv-stack"><SectionHeading title="Acceptance evidence" /><AcceptanceLookup /></section>
      </>}
      <section className="fv-card fv-stack">
        <SectionHeading title={owner ? "Privacy, enforcement and appeals" : "Privacy requests"} />
        {cases.length ? <ul className="fv-unlisted fv-stack">{cases.map(item => <li key={String(item.id)} className="fv-record fv-stack">
          <strong className="capitalize">{String(item.kind)} · {item.resolved_at ? "Resolved" : "Open"}</strong>
          <p>Account {String(item.subject_id)}</p>
          <p className="break-words">{String(item.reason)}</p>
          {item.resolved_at ? <p className="break-words">{String(item.outcome)}</p>
            : <details><summary>Record resolution</summary>
              <LegalForm operation="case-resolve" label="Resolve case">
                <input type="hidden" name="id" value={String(item.id)} />
                <label className="fv-field">Outcome<textarea name="outcome" required maxLength={2000} /></label>
              </LegalForm>
            </details>}
        </li>)}</ul> : <EmptyState>No cases recorded.</EmptyState>}
        <details>
          <summary>Record a case</summary>
          <LegalForm operation="case-open" label="Open case">
            <label className="fv-field">Account UUID<input name="subject" required /></label>
            <label className="fv-field">Case type<select name="kind">
              <option value="privacy">Privacy request</option>
              {owner && <><option value="enforcement">Enforcement</option><option value="appeal">Appeal</option></>}
            </select></label>
            <label className="fv-field">Reason<textarea name="reason" required maxLength={2000} /></label>
          </LegalForm>
        </details>
      </section>
      <section className="fv-card fv-stack">
        <SectionHeading title="Audit history" />
        {audit.length ? <ul className="fv-unlisted fv-stack">{audit.map(event => <li key={String(event.id)} className="fv-record">
          <strong>{String(event.action).split(".").slice(1).join(" · ")}</strong>
          <p>{String(event.created_at)} · {String(event.subject)}</p>
        </li>)}</ul> : <EmptyState>No legal activity recorded.</EmptyState>}
      </section>
    </>}
  </div></div>;
}
