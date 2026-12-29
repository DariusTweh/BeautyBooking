"use client";

import { useActionState, type ReactNode } from "react";
import { ActionForm, Submit } from "@/components/favored/forms-core";
import { policyObject } from "@/lib/stylist-policy";
import { lookupAcceptance, updateLegal } from "./actions";

export function LegalForm({ operation, label, children }: {
  operation: Parameters<typeof updateLegal>[0]; label: string; children: ReactNode;
}) {
  return <ActionForm action={updateLegal.bind(null, operation)} className="fv-stack">
    {(_, pending) => <>{children}<Submit pending={pending}>{label}</Submit></>}
  </ActionForm>;
}

export function AcceptanceLookup() {
  const [state, action, pending] = useActionState(lookupAcceptance, { message: "" });
  const result = policyObject(state.result);
  const records = Array.isArray(result.records) ? result.records.map(policyObject) : [];
  return <form action={action} className="fv-stack">
    <label className="fv-field">Account UUID<input name="account" required /></label>
    <Submit pending={pending}>Find acceptances</Submit>
    {state.message && <p role="status">{state.message}</p>}
    {typeof result.account === "string" && <div className="fv-stack">
      <p>{records.length ? `${records.length} most recent acceptance records` : "No acceptance records for this account."}</p>
      {records.length > 0 && <a href={`/admin/legal/evidence/${result.account}`} className="fv-action fv-action--secondary" download>Export evidence</a>}
      <ul className="fv-unlisted fv-stack">{records.map((record, index) => <li key={index} className="fv-record">
        <strong>{String(record.title)} · {String(record.version)}</strong>
        <p>{String(record.context)} · {String(record.accepted_at)}</p>
        <p>Reference {String(record.subject_id)}</p>
      </li>)}</ul>
    </div>}
  </form>;
}
