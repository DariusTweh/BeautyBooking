"use client";

import { LegalConsent } from "@/components/legal-consent";
import { createStylistDraft } from "@/app/pro/actions";
import type { ActionState } from "@/lib/action-state";
import { useState } from "react";
import { suggestedScheduleZone, specialtyOptions, workLocationOptions } from "@/lib/stylist-setup";
import { ActionForm, Field, SelectField, Submit } from "./favored/forms-core";

export function SpecialtyFields({ state, workLocation, specialty, required = false }: {
  state: ActionState;
  workLocation?: string | null;
  specialty?: string | null;
  required?: boolean;
}) {
  return <>
    <SelectField label="Where do you work?" name="work_location_type" required={required} defaultValue={workLocation ?? ""} state={state}>
      <option value="">Choose a location type</option>
      {Object.entries(workLocationOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </SelectField>
    <SelectField label="Primary specialty" name="specialty" required={required} defaultValue={specialty ?? ""} state={state}>
      <option value="">Choose a specialty</option>
      {Object.entries(specialtyOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </SelectField>
  </>;
}

export function StylistSetupForm({ timezones }: { timezones: string[] }) {
  const [city, setCity] = useState("");
  const [region, setRegion] = useState("");
  const [zone, setZone] = useState("");
  const suggested = suggestedScheduleZone(city, region);
  return <ActionForm action={createStylistDraft}>
    {(state, pending) => <>
      <div className="fv-form-grid">
        <SpecialtyFields state={state} required />
      </div>
      <Field label="Business or display name" name="name" required maxLength={100} state={state}
        hint="You can change this name later in Profile settings." />
      <div className="fv-form-grid">
        <Field label="City" name="city" required maxLength={80} state={state} value={city} onChange={event => setCity(event.target.value)} />
        <Field label="State or region" name="region" required maxLength={80} state={state} value={region} onChange={event => setRegion(event.target.value)} />
      </div>
      <SelectField label="Time zone" name="timezone" value={zone} onChange={event => setZone(event.target.value)} required state={state}>
        <option value="">Choose the time zone for appointments</option>
        {timezones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
      </SelectField>
      {suggested && zone !== suggested && <button type="button" className="fv-action fv-action--secondary" onClick={() => setZone(suggested)}>Use {suggested}</button>}
      <LegalConsent scope="stylist" />
      <Submit pending={pending}>Open workspace</Submit>
    </>}
  </ActionForm>;
}
