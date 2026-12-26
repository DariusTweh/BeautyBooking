"use client";

import { useId, useState } from "react";
import { changePublication, deleteService, saveBusiness, savePrivateDetails, saveSalonLocation, saveService } from "@/app/pro/actions";
import type { Tables } from "@/lib/database.types";
import { braidLengths, braidSizes, hairOptions, menuDetailsInput, serviceTemplates, type ServiceTemplate } from "@/lib/service-templates";
import { SpecialtyFields } from "./stylist-setup-form";
import { ActionForm, Field, SelectField, Submit, TextAreaField } from "./forms";

export function BusinessForm({ business, timezones }: { business: Tables<"businesses"> | null; timezones: string[] }) {
  return (
    <ActionForm action={saveBusiness}>
      {(state, pending) => (
        <>
          <div className="form-grid">
            <Field label="Business name" name="name" state={state} required maxLength={100} defaultValue={business?.name} />
            <Field label="Professional name" name="professional_name" state={state} required maxLength={100} defaultValue={business?.professional_name} />
            <Field label="Booking slug" name="slug" state={state} required minLength={3} maxLength={64}
              hint="Use lowercase letters, numbers and hyphens. This becomes part of your link." defaultValue={business?.slug} />
            <SelectField label="Time zone" name="timezone" defaultValue={business?.timezone ?? "America/Los_Angeles"} state={state}>
              {timezones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
            </SelectField>
            <Field label="City" name="city" state={state} required maxLength={80} defaultValue={business?.city} />
            <Field label="State or region" name="region" state={state} required maxLength={80} defaultValue={business?.region} />
            {business && <SpecialtyFields state={state} workLocation={business.work_location_type} specialty={business.specialty} />}
          </div>
          <TextAreaField label="Public bio (optional)" name="bio" state={state} rows={4} maxLength={1200} defaultValue={business?.bio} />
          <SelectField label="Visibility" name="visibility" state={state} defaultValue={business?.visibility ?? "invite_only"}>
            <option value="invite_only">Invite only</option>
            <option value="public">Public profile</option>
            <option value="marketplace_opt_in">Public profile listed in the professional directory</option>
          </SelectField>
          <p className="muted small">Invite-only profiles use private booking invitations. Marketplace discovery is disabled.</p>
          <Submit pending={pending}>{business ? "Save profile" : "Create draft"}</Submit>
        </>
      )}
    </ActionForm>
  );
}

export function PublicationForm({ published }: { published: boolean }) {
  return (
    <ActionForm action={changePublication.bind(null, published ? "draft" : "published")}>
      {(_, pending) => <Submit pending={pending} className={published ? "button secondary" : "button"}>{published ? "Return to draft" : "Publish profile"}</Submit>}
    </ActionForm>
  );
}

export function PrivateDetailsForm({ address, removeOnly = false }: { address?: string; removeOnly?: boolean }) {
  return (
    <ActionForm action={savePrivateDetails}>
      {(state, pending) => (
        <>
          {removeOnly ? <input type="hidden" name="exact_address" value="" />
            : <TextAreaField label="Exact address (optional)" name="exact_address" state={state} maxLength={300} rows={2} defaultValue={address} />}
          <Submit pending={pending}>{removeOnly ? "Remove saved studio address" : "Save private details"}</Submit>
        </>
      )}
    </ActionForm>
  );
}

export function SalonLocationForm({ address }: { address: string | null }) {
  const [shown, setShown] = useState(!!address);
  return <ActionForm action={saveSalonLocation}>
    {(state, pending) => <>
      <label className="check-label">
        <input type="checkbox" name="show_salon_address" checked={shown} onChange={(event) => setShown(event.target.checked)} />
        Show my commercial salon address on public pages
      </label>
      {shown && <TextAreaField label="Public commercial salon address" name="public_salon_address"
        maxLength={300} rows={2} required defaultValue={address ?? ""} state={state} />}
      <Submit pending={pending}>Save salon visibility</Submit>
    </>}
  </ActionForm>;
}

export function NewServiceForm({ specialty }: { specialty: string | null }) {
  const selectId = useId();
  const [selection, setSelection] = useState("");
  const [applied, setApplied] = useState<{ template?: ServiceTemplate; revision: number }>({ revision: 0 });
  const recommended = serviceTemplates.filter((template) => template.specialty === specialty);
  const others = serviceTemplates.filter((template) => template.specialty !== specialty);

  return <>
    <div className="field">
      <label htmlFor={selectId}>Service template</label>
      <select id={selectId} value={selection} onChange={(event) => setSelection(event.target.value)}>
        <option value="">Start with a blank service</option>
        {recommended.length > 0 && <optgroup label="For your specialty">
          {recommended.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
        </optgroup>}
        <optgroup label={recommended.length ? "Other templates" : "Available templates"}>
          {others.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
        </optgroup>
      </select>
      <p className="muted small">Applying a template replaces entries in the new-service form. Review the details and set your own prices before saving.</p>
      <button type="button" className="button secondary" onClick={() => setApplied({
        template: serviceTemplates.find((template) => template.id === selection),
        revision: applied.revision + 1,
      })}>Apply template</button>
    </div>
    <ServiceForm key={applied.revision} template={applied.template} />
  </>;
}

export function ServiceForm({ service, template }: { service?: Tables<"services">; template?: ServiceTemplate }) {
  const parsed = menuDetailsInput.safeParse(service?.menu_details);
  const details = parsed.success ? parsed.data : null;
  const [braid, setBraid] = useState(!!(details?.size || details?.length || details?.hair || template?.braid));
  return (
    <ActionForm action={saveService.bind(null, service?.id ?? null)} resetOnSuccess={!service}>
      {(state, pending) => (
        <>
          <Field label="Service name" name="name" state={state} required maxLength={100} defaultValue={service?.name ?? template?.name} />
          <TextAreaField label="Description (optional)" name="description" state={state} maxLength={1200} rows={3} defaultValue={details?.notes ?? service?.description} />
          <div className="form-grid">
            <Field label="Duration in minutes" name="duration_minutes" type="number" min={5} max={1440} step={1} required state={state} defaultValue={service?.duration_minutes ?? template?.duration ?? 60} />
            <SelectField label="Status" name="active" state={state} defaultValue={String(service?.active ?? true)}>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </SelectField>
            <Field label="Labor price (USD)" name="labor_cents" inputMode="decimal" required state={state}
              defaultValue={service ? (service.labor_cents / 100).toFixed(2) : undefined} />
            <Field label="Materials price (USD)" name="materials_cents" inputMode="decimal" required state={state}
              defaultValue={((service?.materials_cents ?? 0) / 100).toFixed(2)} />
          </div>
          <Field label="Buffer after appointment (minutes)" name="buffer_minutes" type="number" min={0} max={180}
            step={1} required state={state} defaultValue={service?.buffer_minutes ?? template?.buffer ?? 0} />
          <SelectField label="Booking mode" name="booking_mode" state={state} defaultValue={service?.booking_mode ?? "request"}>
            <option value="request">Request to book</option>
            <option value="instant">Instant booking (preview setting)</option>
          </SelectField>
          <fieldset className="stack">
            <legend>Service options</legend>
            <label className="check-label">
              <input type="checkbox" checked={braid} onChange={(event) => setBraid(event.target.checked)} />
              Include braid details
            </label>
            {braid && <div className="form-grid">
              <SelectField label="Braid size" name="size" state={state} defaultValue={details?.size ?? (template?.braid ? "Medium" : "")}>
                <option value="">Select size</option>
                {braidSizes.map((option) => <option key={option}>{option}</option>)}
              </SelectField>
              <SelectField label="Braid length" name="length" state={state} defaultValue={details?.length ?? (template?.braid ? "Mid-back length" : "")}>
                <option value="">Select length</option>
                {braidLengths.map((option) => <option key={option}>{option}</option>)}
              </SelectField>
              <SelectField label="Hair inclusion" name="hair" state={state} defaultValue={details?.hair ?? ""}>
                <option value="">Select hair inclusion</option>
                {hairOptions.map((option) => <option key={option}>{option}</option>)}
              </SelectField>
            </div>}
            <TextAreaField label="Add-on (optional)" name="addOn" state={state} maxLength={160} rows={3}
              defaultValue={details?.addOn} hint="Enter one add-on per line, such as curly ends or take-down. The pricing choice below applies to this list." />
            <SelectField label="How to price the add-on" name="addOnMode" state={state} defaultValue={details?.addOnMode ?? "quote"}>
              <option value="quote">Confirm price and duration in the quote</option>
              <option value="included">Included in the price and duration above</option>
            </SelectField>
          </fieldset>
          <Submit pending={pending}>{service ? "Save service" : "Add service"}</Submit>
        </>
      )}
    </ActionForm>
  );
}

export function DeleteServiceForm({ service }: { service: Tables<"services"> }) {
  return (
    <details className="delete-service">
      <summary>Delete service</summary>
      <p className="muted small">This removes {service.name} from your menu.</p>
      <ActionForm action={deleteService.bind(null, service.id)}>
        {(_, pending) => <Submit pending={pending} className="button danger">Confirm deletion</Submit>}
      </ActionForm>
    </details>
  );
}
