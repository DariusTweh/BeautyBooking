"use client";

import { useState } from "react";
import { savePolicy } from "@/app/pro/policy-actions";
import { ActionForm,Submit } from "./forms";
import { policyChecks,policyNumbers,policyText,policyObject } from "@/lib/stylist-policy";
import { guidanceLines } from "@/lib/booking-guidance";
import type { Json } from "@/lib/database.types";

export function StylistPolicyEditor({service,view}:{service:string|null;view:Json}) {
  const [useTemplate,setUseTemplate]=useState(false);
  const state=policyObject(view);
  const draft=policyObject(state.draft);
  const effective=policyObject(state.effective);
  const revision=typeof state.revision==="number" ? state.revision : 0;
  const published=policyObject(state.published);
  const canUseTemplate=!service && !revision && !Object.keys(published).length;
  const current: ReturnType<typeof policyObject> = revision ? draft : canUseTemplate && useTemplate
    ? {cancellation_hours:48,late_minutes:15,washed_hair:true,detangled:true,enabled:true} : published;
  const preview=guidanceLines(canUseTemplate && useTemplate ? current : effective);
  return <>
    <p>Use the fields that apply to this scope. Blank service fields inherit published business defaults. Fixed deposits and percentages apply to new eligible direct-charge sandbox quotes. Late and rescheduling fees are disclosures for review.</p>
    {canUseTemplate && !useTemplate &&
      <button className="fv-action fv-action--secondary" type="button" onClick={()=>setUseTemplate(true)}>Use a preparation template</button>}
    <ActionForm key={`${revision}-${useTemplate}`} className="fv-stack" action={savePolicy.bind(null,service,revision,false)}>
      {(_,pending)=><>
        <div className="fv-form-grid">{policyNumbers.map(([field,label,max,currency])=><label className="fv-field" key={field}>
          {label}{currency ? " (USD)" : ""}
          <input name={field} type="number" min={currency ? ".01" : "1"} max={currency ? max/100 : max} step={currency ? ".01" : "1"}
            defaultValue={typeof current[field]==="number" ? currency ? (current[field]/100).toFixed(2) : current[field] : ""} />
        </label>)}</div>
        <div className="fv-form-grid">{policyChecks.map(([field,label])=><label className="fv-field" key={field}>
          {label}
          <select name={field} defaultValue={current[field]===true ? "yes" : current[field]===false ? "no" : ""}>
            <option value="">{service ? "Inherit business policy" : "Unspecified"}</option><option value="yes">Yes</option><option value="no">No</option>
          </select>
        </label>)}</div>
        <details><summary>Instructions, exceptions and refund conditions</summary>
          <div className="fv-stack">{policyText.map(([field,label])=><label className="fv-field" key={field}>{label}
            <textarea name={field} maxLength={500} rows={2} defaultValue={typeof current[field]==="string" ? current[field] : ""} />
          </label>)}</div>
        </details>
        <Submit pending={pending}>Save policy draft</Submit>
      </>}
    </ActionForm>
    <section className="fv-record fv-stack">
      <h3>{revision ? "Saved draft preview" : canUseTemplate && useTemplate ? "Suggested policy preview" : "Published policy preview"}</h3>
      {preview.length ? <ul>{preview.map(line=><li key={line}>{line}</li>)}</ul> : <p>No structured requirements to show.</p>}
      {!!revision && <ActionForm className="fv-stack" action={savePolicy.bind(null,service,revision,true)}>
        {(_,pending)=><><label className="fv-check"><input type="checkbox" name="approve" required />I have reviewed the saved draft.</label>
          <Submit pending={pending}>Publish policy</Submit></>}
      </ActionForm>}
    </section>
  </>;
}
