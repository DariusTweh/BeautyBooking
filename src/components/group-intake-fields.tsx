"use client";

import { useState } from "react";
import { toggleServiceOption } from "@/lib/service-templates";
import { money } from "@/lib/format";
import type { GroupService } from "@/lib/group-booking";

export function GroupIntakeFields({ services, initial, notes, chosen }: {
  services: GroupService[];
  initial?: string | null;
  notes?: string;
  chosen?: string[];
}) {
  const [serviceId,setServiceId]=useState(initial ?? "");
  const [extras,setExtras]=useState(chosen ?? []);
  const service=services.find(item=>item.id===serviceId);
  const addOns=(service?.addOns ?? []).filter(extra=>extras.includes(extra.id));
  return <>
    <label className="fv-field">Choose your service
      <select name="service" required value={serviceId} onChange={event=>{setServiceId(event.target.value);setExtras([]);}}>
        <option value="" disabled>Select from the stylist’s menu</option>
        {services.map(item=><option key={item.id} value={item.id}>
          {item.name} · {money(item.labor+item.materials)} · {item.duration} min
        </option>)}
      </select>
    </label>
    {service && <div className="fv-stack">
      {[service.size,service.length,service.hair].some(Boolean) && <p>{[service.size,service.length,service.hair].filter(Boolean).join(" · ")}</p>}
      {service.preparation && <p>Preparation · {service.preparation}</p>}
      {service.requirements && <p>Service requirements · {service.requirements}</p>}
      {!!service.addOns?.length && <fieldset className="fv-fieldset fv-stack">
        <legend>Optional add-ons</legend>
        {service.addOns.map(extra=><label className="fv-check" key={extra.id}>
          <input type="checkbox" name="extra" value={extra.id} checked={extras.includes(extra.id)}
            onChange={event=>setExtras(current=>toggleServiceOption(service.optionGroups ?? [], current, extra.id, event.target.checked))} />
          {extra.name} · {money(extra.cents)} · +{extra.minutes} min
        </label>)}
      </fieldset>}
      <p>Estimated service · {money(service.labor+service.materials+addOns.reduce((sum,item)=>sum+item.cents,0))} · {service.duration+addOns.reduce((sum,item)=>sum+item.minutes,0)} min</p>
    </div>}
    <label className="fv-field">Private service notes (optional)<textarea name="intake" defaultValue={notes} maxLength={1000} rows={3} /></label>
  </>;
}
