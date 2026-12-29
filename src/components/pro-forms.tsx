"use client";

import { LegalConsent } from "@/components/legal-consent";
import { useState } from "react";
import { changePublication, deleteService, saveBusiness, savePrivateDetails, saveSalonLocation } from "@/app/pro/actions";
import type { Tables } from "@/lib/database.types";
import { SpecialtyFields } from "./stylist-setup-form";
import { ActionForm, Field, SelectField, Submit, TextAreaField } from "./favored/forms-core";

export function BusinessForm({ business, timezones }: { business: Tables<"businesses"> | null; timezones: string[] }) {
  return (
    <ActionForm action={saveBusiness}>
      {(state, pending) => (
        <>
          <div className="fv-form-grid">
            <Field label="Business name" name="name" state={state} required maxLength={100} defaultValue={business?.name} />
            <Field label="Professional name" name="professional_name" state={state} required maxLength={100} defaultValue={business?.professional_name} />
            <Field label="Booking slug" name="slug" state={state} required minLength={3} maxLength={64}
              hint="Use lowercase letters, numbers and hyphens. This becomes part of your link." defaultValue={business?.slug} />
            {!business && <SelectField label="Time zone" name="timezone" defaultValue="UTC" state={state}>
              {timezones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
            </SelectField>}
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
          <p className="fv-muted fv-small">Invite-only profiles use private booking invitations.</p>
          {!business && <LegalConsent scope="stylist" />}
          <Submit pending={pending}>{business ? "Save profile" : "Create draft"}</Submit>
        </>
      )}
    </ActionForm>
  );
}

export function PublicationForm({ published }: { published: boolean }) {
  return (
    <ActionForm action={changePublication.bind(null, published ? "draft" : "published", undefined)}>
      {(_, pending) => <>{!published && <LegalConsent scope="stylist" />}<Submit pending={pending} className={published ? "fv-action fv-action--secondary" : "fv-action"}>{published ? "Return to draft" : "Publish profile"}</Submit></>}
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
      <label className="fv-check">
        <input type="checkbox" name="show_salon_address" checked={shown} onChange={(event) => setShown(event.target.checked)} />
        Show my commercial salon address on public pages
      </label>
      {shown && <TextAreaField label="Public commercial salon address" name="public_salon_address"
        maxLength={300} rows={2} required defaultValue={address ?? ""} state={state} />}
      <Submit pending={pending}>Save salon visibility</Submit>
    </>}
  </ActionForm>;
}

export function DeleteServiceForm({ service }: { service: Tables<"services"> }) {
  return (
    <details className="delete-service">
      <summary>Delete service</summary>
      <p className="fv-muted fv-small">This removes {service.name} from your menu.</p>
      <ActionForm action={deleteService.bind(null, service.id)}>
        {(_, pending) => <Submit pending={pending} className="fv-action fv-action--danger">Confirm deletion</Submit>}
      </ActionForm>
    </details>
  );
}
