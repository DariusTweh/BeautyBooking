"use client";

import { useActionState, useRef, useState, type ReactNode } from "react";
import { writeGroup } from "@/app/group-actions";
import type { GroupDetail, GroupGuest, GroupService } from "@/lib/group-booking";
import { money } from "@/lib/format";

export function GroupActionForm({ command,target,operation,label,children }: {
  command: string; target: string; operation: string; label: string; children?: ReactNode;
}) {
  const [state,action,pending] = useActionState(writeGroup.bind(null,command,target,operation),{message:""});
  const [copied,setCopied] = useState(false);
  const inviteField = useRef<HTMLInputElement>(null);
  return <form className="stack" action={action}>
    {children}
    <button className="button secondary" disabled={pending}>{pending ? "Saving…" : label}</button>
    {state.message && <p role="status" className={state.ok ? "feedback" : "feedback error"}>{state.message}</p>}
    {state.invitePath && <div className="stack">
      <label className="field">Private guest invite link <input ref={inviteField} readOnly
        value={typeof window === "undefined" ? state.invitePath : window.location.origin+state.invitePath} /></label>
      <button type="button" className="button secondary" onClick={async ()=>{
        try {await navigator.clipboard.writeText(inviteField.current?.value ?? "");setCopied(true);}
        catch {inviteField.current?.select();}
      }}>{copied ? "Link copied" : "Copy invitation"}</button>
    </div>}
  </form>;
}

export function GroupStartFields({ start,occurrence,includeReady,ready,readyOccurrence }: {
  start?: string; occurrence?: string; includeReady?: boolean; ready?: string | null; readyOccurrence?: string;
}) {
  return <div className="form-grid">
    <label className="field">Event start <input type="datetime-local" name="start" step={900} defaultValue={start} required /></label>
    <label className="field">Event start occurrence
      <select name="startOccurrence" defaultValue={occurrence ?? "first"}>
        <option value="first">First or only time</option><option value="second">Second time when clocks go back</option>
      </select>
    </label>
    {includeReady && <>
      <label className="field">Ready by (optional) <input type="datetime-local" name="ready" defaultValue={ready ?? ""}/></label>
      <label className="field">Ready-by occurrence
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
  return <div className="stack">
    {rows.map(({key,guest},i)=><fieldset className="panel stack" key={key}>
      <legend>Guest {i+1}</legend>
      <input type="hidden" name="guestId" value={guest?.id ?? ""} />
      <label className="field">Guest {i+1} name <input name="name" defaultValue={guest?.name} maxLength={80} required readOnly={guest?.linked}/></label>
      <label className="field">Guest {i+1} service
        <select name="service" defaultValue={services.some(item=>item.id===guest?.service) ? guest?.service ?? "" : ""} required>
          <option value="" disabled>Choose a service</option>
          {services.map(item=><option key={item.id} value={item.id}>{item.name} · {money(item.labor+item.materials)} · {item.duration} min</option>)}
        </select>
      </label>
      <label className="field">Guest {i+1} intake notes (optional) <textarea name="intake" defaultValue={guest?.intake} maxLength={1000} rows={2}/></label>
      {rows.length>minimum && <button className="button secondary" type="button" onClick={()=>setRows(current=>current.filter(row=>row.key!==key))}>Remove guest {i+1}</button>}
    </fieldset>)}
    {rows.length<12 && <button type="button" className="button secondary" onClick={()=>{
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
      return <fieldset className="panel stack" key={guest.id}>
        <legend>{i+1}. {guest.name} · {guest.serviceSnapshot.name}</legend>
        <input type="hidden" name="guest" value={guest.id}/>
        <div className="form-grid">
          <label className="field">Labor price (USD) <input name="labor" type="number" min="0" max="99999.99" step=".01" defaultValue={(defaults.labor/100).toFixed(2)} required/></label>
          <label className="field">Materials price (USD) <input name="materials" type="number" min="0" max="99999.99" step=".01" defaultValue={(defaults.materials/100).toFixed(2)} required/></label>
          <label className="field">Service duration (minutes) <input name="duration" type="number" min="5" max="720" defaultValue={defaults.duration} required/></label>
          <label className="field">Buffer after service (minutes) <input name="buffer" type="number" min="0" max="180" defaultValue={defaults.buffer} required/></label>
        </div>
        <label className="field">Guest preparation <textarea name="prep" defaultValue={prior?.prep} maxLength={1000} rows={2}/></label>
        <div className="actions">
          {i>0 && <button className="button secondary" type="button" onClick={()=>move(i,-1)}>Move {guest.name} earlier</button>}
          {i<guests.length-1 && <button className="button secondary" type="button" onClick={()=>move(i,1)}>Move {guest.name} later</button>}
        </div>
      </fieldset>;
    })}
    <label className="field">Group agreement <textarea name="terms" defaultValue={(group.offered??group.accepted)?.terms ??
      "The organizer and stylist can request cancellation before the event starts. Accepted price changes and any payments are shown in the group dashboard."} maxLength={1000} required rows={3}/></label>
  </>;
}
