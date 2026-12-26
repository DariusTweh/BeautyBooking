"use client";

import { changePublication, deleteService, saveBusiness, savePrivateDetails, saveService } from "@/app/pro/actions";
import type { Tables } from "@/lib/database.types";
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
            <option value="marketplace_opt_in">Public profile with future marketplace opt-in</option>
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

export function PrivateDetailsForm({ address }: { address?: string }) {
  return (
    <ActionForm action={savePrivateDetails}>
      {(state, pending) => (
        <>
          <TextAreaField label="Exact address (optional)" name="exact_address" state={state} maxLength={300} rows={2} defaultValue={address} />
          <Submit pending={pending}>Save private details</Submit>
        </>
      )}
    </ActionForm>
  );
}

export function ServiceForm({ service }: { service?: Tables<"services"> }) {
  return (
    <ActionForm action={saveService.bind(null, service?.id ?? null)} resetOnSuccess={!service}>
      {(state, pending) => (
        <>
          <Field label="Service name" name="name" state={state} required maxLength={100} defaultValue={service?.name} />
          <TextAreaField label="Description (optional)" name="description" state={state} maxLength={1200} rows={3} defaultValue={service?.description} />
          <div className="form-grid">
            <Field label="Duration in minutes" name="duration_minutes" type="number" min={5} max={1440} step={1} required state={state} defaultValue={service?.duration_minutes ?? 60} />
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
            step={1} required state={state} defaultValue={service?.buffer_minutes ?? 0} />
          <SelectField label="Booking mode" name="booking_mode" state={state} defaultValue={service?.booking_mode ?? "request"}>
            <option value="request">Request to book</option>
            <option value="instant">Instant booking (preview setting)</option>
          </SelectField>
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
