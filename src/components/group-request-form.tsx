"use client";

import { useActionState, useRef, useState } from "react";
import { saveGroupRequestDraft } from "@/app/group-actions";
import type { GroupRequestDraft } from "@/lib/group-request-draft";
import type { GroupService } from "@/lib/group-booking";
import { money } from "@/lib/format";
import { GroupStartFields } from "./group-forms";

export function GroupRequestForm({ slug, privateLink, operation, revision, draft, services, occasions }: {
  slug: string;
  privateLink: boolean;
  operation: string;
  revision: number;
  draft: GroupRequestDraft;
  services: GroupService[];
  occasions: { value: string; label: string }[];
}) {
  const [state, action, pending] = useActionState(saveGroupRequestDraft.bind(null, slug, privateLink, operation, revision), { message: "" });
  const value = state.payload ?? draft;
  return <form action={action} className="fv-stack">
    <label className="fv-field">Event name<input name="title" defaultValue={value.title} maxLength={100} required /></label>
    <label className="fv-field">Occasion<select name="occasion" defaultValue={value.occasion}>
      {occasions.map(occasion => <option key={occasion.value} value={occasion.value}>{occasion.label}</option>)}
    </select></label>
    <GroupStartFields start={value.start} occurrence={value.startOccurrence} includeReady ready={value.ready} readyOccurrence={value.readyOccurrence} />
    <label className="fv-field">Venue or area (optional)<input name="location" defaultValue={value.location} maxLength={120} /></label>
    <DraftParticipants key={state.revision ?? revision} guests={value.guests} services={services} />
    <div className="fv-actions">
      <button type="submit" name="draft-action" value="save" formNoValidate className="fv-action fv-action--secondary" disabled={pending}>Save draft</button>
      <button type="submit" name="draft-action" value="submit" className="fv-action" disabled={pending}>Send group request</button>
    </div>
    {state.message && <p role="status" className={state.ok ? "fv-feedback" : "fv-feedback fv-error"}>{state.message}</p>}
  </form>;
}

function DraftParticipants({ guests, services }: { guests: GroupRequestDraft["guests"]; services: GroupService[] }) {
  const [rows,setRows] = useState<{ key: number; guest?: GroupRequestDraft["guests"][number] }[]>(() => Array.from({ length: Math.max(2, guests.length) }, (_, key) => ({ key, guest: guests[key] })));
  const next = useRef(rows.length);
  return <div className="fv-stack">
    {rows.map(({key,guest}, index) => <fieldset key={key} className="fv-card fv-stack">
      <legend>Guest {index + 1}</legend>
      <label className="fv-field">Guest {index + 1} name (optional)<input name="name" defaultValue={guest?.name} maxLength={80} /></label>
      <label className="fv-field">Guest {index + 1} service<select name="service" defaultValue={guest?.service ?? ""}>
        <option value="">Choose later</option>
        {services.map(service => <option key={service.id} value={service.id}>{service.name} · {money(service.labor + service.materials)} · {service.duration} min</option>)}
      </select></label>
      <label className="fv-field">Guest {index + 1} intake notes (optional)<textarea name="intake" defaultValue={guest?.intake} maxLength={1000} rows={2} /></label>
      <label className="fv-check"><input type="checkbox" name="sponsor" value={index} defaultChecked={guest?.sponsor} /> I plan to pay for this participant</label>
      <button type="button" className="fv-action fv-action--secondary" onClick={() => setRows(current => current.filter(row => row.key !== key))}>Remove guest {index + 1}</button>
    </fieldset>)}
    {rows.length < 10 && <button type="button" className="fv-action fv-action--secondary" onClick={() => {
      const key = next.current++;
      setRows(current => [...current,{ key }]);
    }}>Add guest</button>}
  </div>;
}
