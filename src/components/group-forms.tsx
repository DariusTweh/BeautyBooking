"use client";

import { LegalConsent } from "@/components/legal-consent";
import { startTransition, useActionState, useRef, useState, type ReactNode } from "react";
import { writeGroup } from "@/app/group-actions";
import type { GroupDetail, GroupGuest, GroupService } from "@/lib/group-booking";
import { money } from "@/lib/format";
import { bookingTime } from "@/lib/booking-format";

export function GroupActionForm({ command,target,operation,label,children,timezone }: {
  command: string; target: string; operation: string; label: string; children?: ReactNode; timezone?: string;
}) {
  const [state,action,pending] = useActionState(writeGroup.bind(null,command,target,operation),{message:""});
  const [copied,setCopied] = useState(false);
  const inviteField = useRef<HTMLInputElement>(null);
  return <form className="fv-stack" action={action} onSubmit={event => {
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!(submitter instanceof HTMLButtonElement) || submitter.value !== "preview") return;
    event.preventDefault();
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => action(data));
  }}>
    {children}
    {command === "accept" && <LegalConsent scope="group" />}
    <button className="fv-action fv-action--secondary" disabled={pending}>{pending ? "Saving…" : label}</button>
    {state.message && <p role="status" className={state.ok ? "fv-feedback" : "fv-feedback fv-error"}>{state.message}</p>}
    {state.suggested?.length && timezone ? <ul className="fv-unlisted fv-stack">
      {state.suggested.map((item,index)=><li key={index} className="fv-record">{item.name} · {bookingTime(item.startsAt,timezone)}</li>)}
    </ul> : null}
    {state.invitePath && <div className="fv-stack">
      <label className="fv-field">Private guest invite link <input ref={inviteField} readOnly
        value={typeof window === "undefined" ? state.invitePath : window.location.origin+state.invitePath} /></label>
      <button type="button" className="fv-action fv-action--secondary" onClick={async ()=>{
        try {await navigator.clipboard.writeText(inviteField.current?.value ?? "");setCopied(true);}
        catch {inviteField.current?.select();}
      }}>{copied ? "Link copied" : "Copy invitation"}</button>
    </div>}
  </form>;
}

export function GroupStartFields({ start,occurrence,includeReady,ready,readyOccurrence,required = true }: {
  start?: string; occurrence?: string; includeReady?: boolean; ready?: string | null; readyOccurrence?: string; required?: boolean;
}) {
  return <div className="fv-form-grid">
    <label className="fv-field">Event start <input type="datetime-local" name="start" step={900} defaultValue={start} required={required} /></label>
    <label className="fv-field">Event start occurrence
      <select name="startOccurrence" defaultValue={occurrence ?? "first"}>
        <option value="first">First or only time</option><option value="second">Second time when clocks go back</option>
      </select>
    </label>
    {includeReady && <>
      <label className="fv-field">Ready by (optional) <input type="datetime-local" name="ready" defaultValue={ready ?? ""}/></label>
      <label className="fv-field">Ready-by occurrence
        <select name="readyOccurrence" defaultValue={readyOccurrence ?? "first"}>
          <option value="first">First or only time</option><option value="second">Second time when clocks go back</option>
        </select>
      </label>
    </>}
  </div>;
}

type RosterRow = { key: number; guest?: GroupGuest };

export function GroupRosterFields({ services, guests, minimum }: { services: GroupService[]; guests: GroupGuest[]; minimum: number }) {
  const initial = guests.filter(guest=>guest.requested);
  const [rows,setRows] = useState<RosterRow[]>(()=>Array.from({length:Math.max(minimum,initial.length)},(_,i)=>({key:i,guest:initial[i]})));
  const next = useRef(rows.length);
  return <div className="fv-stack">
    {rows.map(({key,guest},i)=><fieldset className="fv-card fv-stack" key={key}>
      <legend>Guest {i+1}</legend>
      <input type="hidden" name="guestId" value={guest?.id ?? ""} />
      <label className="fv-field">Guest {i+1} name <input name="name" defaultValue={guest?.name} maxLength={80} required readOnly={guest?.linked}/></label>
      <label className="fv-field">Guest {i+1} service
        <select name="service" defaultValue={services.some(item=>item.id===guest?.service) ? guest?.service ?? "" : ""}>
          <option value="">Choose later</option>
          {services.map(item=><option key={item.id} value={item.id}>{item.name} · {money(item.labor+item.materials)} · {item.duration} min</option>)}
        </select>
      </label>
      <label className="fv-field">Guest {i+1} intake notes (optional) <textarea name="intake" defaultValue={guest?.intake} maxLength={1000} rows={2}/></label>
      {rows.length>minimum && <button className="fv-action fv-action--secondary" type="button" onClick={()=>setRows(current=>current.filter(row=>row.key!==key))}>Remove guest {i+1}</button>}
    </fieldset>)}
    {rows.length<Math.max(10,initial.length) && <button type="button" className="fv-action fv-action--secondary" onClick={()=>{
      const key=next.current++;
      setRows(current=>[...current,{key}]);
    }}>Add guest</button>}
  </div>;
}

export function GroupQuoteFields({ group }: { group: GroupDetail }) {
  const [guests,setGuests] = useState(()=>group.guests.filter(guest=>guest.requested));
  const move = (i: number, by: number) => setGuests(current=>{
    const result=[...current];
    [result[i],result[i+by]]=[result[i+by],result[i]];
    return result;
  });
  return <>
    <input type="hidden" name="revision" value={group.revision}/>
    <GroupStartFields start={group.start} occurrence={group.startOccurrence}/>
    {guests.map((guest,i)=>{
      const prior=(group.offered??group.accepted)?.items.find(item=>item.id===guest.id&&item.service===guest.serviceSnapshot.name);
      const defaults=prior??guest.serviceSnapshot;
      return <fieldset className="fv-card fv-stack" key={guest.id}>
        <legend>{i+1}. {guest.name} · {guest.serviceSnapshot.name}</legend>
        <input type="hidden" name="guest" value={guest.id}/>
        <div className="fv-form-grid">
          <label className="fv-field">Labor price (USD) <input name="labor" type="number" min="0" max="99999.99" step=".01" defaultValue={(defaults.labor/100).toFixed(2)} required/></label>
          <label className="fv-field">Materials price (USD) <input name="materials" type="number" min="0" max="99999.99" step=".01" defaultValue={(defaults.materials/100).toFixed(2)} required/></label>
          <label className="fv-field">Service duration (minutes) <input name="duration" type="number" min="5" max="720" defaultValue={defaults.duration} required/></label>
          <label className="fv-field">Buffer after service (minutes) <input name="buffer" type="number" min="0" max="180" defaultValue={defaults.buffer} required/></label>
        </div>
        <label className="fv-field">Guest preparation <textarea name="prep" defaultValue={prior?.prep ?? guest.serviceSnapshot.preparation ?? ""} maxLength={1000} rows={2}/></label>
        <details>
          <summary>Assign an individual appointment date</summary>
          <div className="fv-form-grid">
            <label className="fv-field">Appointment date for {guest.name}<input type="date" name="appointmentDay" /></label>
            <label className="fv-field">Appointment time for {guest.name}<input type="time" name="appointmentTime" step={900} /></label>
            <label className="fv-field">Time occurrence
              <select name="appointmentOccurrence" defaultValue="first">
                <option value="first">First or only time</option><option value="second">Second time when clocks go back</option>
              </select>
            </label>
          </div>
        </details>
        <div className="fv-actions">
          {i>0 && <button className="fv-action fv-action--secondary" type="button" onClick={()=>move(i,-1)}>Move {guest.name} earlier</button>}
          {i<guests.length-1 && <button className="fv-action fv-action--secondary" type="button" onClick={()=>move(i,1)}>Move {guest.name} later</button>}
        </div>
      </fieldset>;
    })}
    <label className="fv-field">Group agreement <textarea name="terms" defaultValue={(group.offered??group.accepted)?.terms ??
      "The organizer and stylist can request cancellation before the event starts. Accepted price changes and any payments are shown in the group dashboard."} maxLength={1000} required rows={3}/></label>
    <button type="submit" name="schedule-action" value="preview" className="fv-action fv-action--secondary">Suggest times from assigned dates</button>
  </>;
}
