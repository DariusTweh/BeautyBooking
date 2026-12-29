"use client";

import { ActionForm, SelectField, Submit, TextAreaField } from "./favored/forms-core";
import { updateCaseWork } from "@/app/admin/operations/actions";
import type { StaffCaseDetails } from "./staff-case-work";

const labels: Record<string, string> = {
  case_assign: "Assigned", case_unassign: "Assignment released", case_priority: "Priority updated",
  case_note: "Internal note added", case_review: "Review started", case_resolve: "Case resolved",
  case_refund: "Refund approved", case_exclude_attribution: "Attribution excluded",
};

export function StaffCaseWorkControls({ id, operations, item }: {
  id: string; operations: [string, string, string]; item: StaffCaseDetails;
}) {
  return <section className="fv-card fv-stack">
    <h2>{item.topic === "late_fee" ? "Late fee review" : "Case assignment"}</h2>
    <p>Priority <strong className="capitalize">{item.priority}</strong> · {item.mine ? "Assigned to you" : item.assigned ? "Assigned" : "Unassigned"}</p>
    {item.canChange && <>
      {(!item.assigned || item.mine) && <ActionForm action={updateCaseWork.bind(null, id, operations[0])}>{(_, pending) => <>
        <input type="hidden" name="command" value={item.mine ? "unassign" : "assign"} />
        <div><Submit pending={pending}>{item.mine ? "Release assignment" : "Assign to me"}</Submit></div>
      </>}</ActionForm>}
      <ActionForm action={updateCaseWork.bind(null, id, operations[1])}>{(_, pending) => <>
        <input type="hidden" name="command" value="priority" />
        <SelectField label="Case priority" name="value" defaultValue={item.priority}>
          <option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option>
        </SelectField>
        <div><Submit pending={pending}>Save priority</Submit></div>
      </>}</ActionForm>
      <ActionForm action={updateCaseWork.bind(null, id, operations[2])} resetOnSuccess>{(_, pending) => <>
        <input type="hidden" name="command" value="note" />
        <TextAreaField label="Staff-only note" name="value" required maxLength={2000} rows={3} />
        <div><Submit pending={pending}>Add internal note</Submit></div>
      </>}</ActionForm>
    </>}
    {!!item.notes.length && <ul className="fv-records">{item.notes.map(note => <li key={note.id}>
      <p className="fv-message">{note.body}</p><time dateTime={note.at}>{new Date(note.at).toLocaleString("en-US", { timeZone: "UTC" })} UTC</time>
    </li>)}</ul>}
    {!!item.activity.length && <details>
      <summary>Staff activity</summary>
      <ul className="fv-records">{item.activity.map(event => <li key={event.id}>
        {labels[event.action]} · {event.mine ? "You" : "Staff"} · <time dateTime={event.at}>{new Date(event.at).toLocaleString("en-US", { timeZone: "UTC" })} UTC</time>
      </li>)}</ul>
    </details>}
  </section>;
}
