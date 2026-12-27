"use client";

import { useId, useState } from "react";
import { changeSchedule, createInvitation, revokeInvitation } from "@/app/pro/scheduling-actions";
import { schedulingTerms } from "@/lib/booking-format";
import { ActionForm, Field, SelectField, Submit, TextAreaField } from "./forms";

export function ScheduleWindowForm({ today }: { today: string }) {
  const [closed, setClosed] = useState(false);
  return <ActionForm action={changeSchedule}>
    {(state, pending) => <>
      <input type="hidden" name="operation" value={closed ? "closed" : "override"} />
      <Field label="Exception date" type="date" name="day" required defaultValue={today} state={state} />
      <label className="check-label"><input type="checkbox" checked={closed} onChange={(event) => setClosed(event.target.checked)} />
        Closed all day
      </label>
      {!closed && <>
        <div className="form-grid">
          <Field label="Opens" name="opens" type="time" required defaultValue="09:00" state={state} />
          <Field label="Closes" name="closes" type="time" required defaultValue="17:00" state={state} />
        </div>
        <label className="check-label"><input name="overnight" type="checkbox" /> Closes next day</label>
      </>}
      <Submit pending={pending}>Save date exception</Submit>
    </>}
  </ActionForm>;
}

export function RemoveScheduleException({ id }: { id: string }) {
  return <ActionForm action={changeSchedule}>
    {(_, pending) => <>
      <input type="hidden" name="operation" value="remove_exception" />
      <input type="hidden" name="id" value={id} />
      <Submit pending={pending} className="button secondary">Remove exception</Submit>
    </>}
  </ActionForm>;
}

export function SchedulingSettingsForm({ hold, terms }: { hold?: number; terms?: string }) {
  const errorId = useId();
  return <ActionForm action={changeSchedule}>
    {(state, pending) => <>
      <input type="hidden" name="operation" value="settings" />
      <Field label="Quote hold in minutes" name="hold" type="number" min={5} max={120} defaultValue={hold ?? 15} required state={state} />
      <TextAreaField label="Cancellation terms for new quotes" name="terms" required maxLength={1000} rows={3}
        defaultValue={terms ?? schedulingTerms} state={state} />
      <label className="check-label">
        <input type="checkbox" name="terms_reviewed" required aria-invalid={!!state.fields?.terms_reviewed}
          aria-describedby={state.fields?.terms_reviewed ? errorId : undefined} />
        I’ve reviewed the terms my clients will see on new quotes.
      </label>
      {state.fields?.terms_reviewed && <p id={errorId} className="field-error">{state.fields.terms_reviewed[0]}</p>}
      <Submit pending={pending}>Save scheduling settings</Submit>
    </>}
  </ActionForm>;
}

export function InviteForm() {
  const [copyStatus, setCopyStatus] = useState("");
  return <ActionForm action={createInvitation}>
    {(state, pending) => {
      const path = "path" in state && typeof state.path === "string" ? state.path : undefined;
      return <>
        <SelectField label="Link expires in" name="hours" defaultValue="48">
          <option value="24">24 hours</option><option value="48">48 hours</option><option value="72">72 hours</option><option value="168">7 days</option>
        </SelectField>
        <Submit pending={pending}>Create invite link</Submit>
        {path && <div className="booking-summary stack">
          <Field label="Private invite path" name="link-preview" value={path} readOnly />
          <button type="button" className="button secondary" onClick={async () => {
            try {
              await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
              setCopyStatus("Link copied.");
            } catch {
              setCopyStatus("Select the link text and copy it manually.");
            }
          }}>Copy full link</button>
          {copyStatus && <p role="status">{copyStatus}</p>}
          <p className="small">Save this link now. Only its status is stored in your workspace.</p>
        </div>}
      </>;
    }}
  </ActionForm>;
}

export function RevokeInviteForm({ id }: { id: string }) {
  return <ActionForm action={revokeInvitation.bind(null, id)}>
    {(_, pending) => <Submit pending={pending} className="button secondary">Revoke invitation</Submit>}
  </ActionForm>;
}
