"use client";

import { createStylistDraft } from "@/app/pro/actions";
import type { ActionState } from "@/lib/action-state";
import { specialtyOptions, workLocationOptions } from "@/lib/stylist-setup";
import { ActionForm, Field, SelectField, Submit } from "./forms";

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
  return <ActionForm action={createStylistDraft}>
    {(state, pending) => <>
      <div className="form-grid">
        <SpecialtyFields state={state} required />
      </div>
      <Field label="Business or display name" name="name" required maxLength={100} state={state}
        hint="You can change this name later in Profile settings." />
      <div className="form-grid">
        <Field label="City" name="city" required maxLength={80} state={state} />
        <Field label="State or region" name="region" required maxLength={80} state={state} />
      </div>
      <SelectField label="Time zone" name="timezone" defaultValue="" required state={state}>
        <option value="">Choose the time zone for appointments</option>
        {timezones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
      </SelectField>
      <Submit pending={pending}>Open workspace</Submit>
    </>}
  </ActionForm>;
}
