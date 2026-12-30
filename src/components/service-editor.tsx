"use client";

import { SectionHeading } from "./favored/ui";
import { useActionState, useId, useState } from "react";
import { bulkServices, duplicateService, importServices, saveAddOn, saveService } from "@/app/pro/actions";
import type { Tables } from "@/lib/database.types";
import { duration, money } from "@/lib/format";
import { braidLengths, braidSizes, hairOptions, menuDetailsInput, serviceTemplates, type ServiceTemplate } from "@/lib/service-templates";
import { specialtyOptions } from "@/lib/stylist-setup";
import { ActionForm, Field, SelectField, Submit, TextAreaField } from "./favored/forms-core";
import { DeleteServiceForm } from "./pro-forms";

type Service = Tables<"services">;
type AddOn = Tables<"service_add_ons">;

function DurationFields({ value = 60 }: { value?: number }) {
  return <div className="fv-duration">
    <SelectField label="Hours" name="hours" defaultValue={Math.floor(value / 60)}>
      {Array.from({ length: 25 }, (_, hour) => <option key={hour} value={hour}>{hour}</option>)}
    </SelectField>
    <SelectField label="Minutes" name="minutes" defaultValue={value % 60}>
      {Array.from({ length: 60 }, (_, minute) => <option key={minute} value={minute}>{String(minute).padStart(2, "0")}</option>)}
    </SelectField>
  </div>;
}

function ServiceEditor({ service, template, addons, variation = false }: {
  service?: Service; template?: ServiceTemplate; addons: AddOn[]; variation?: boolean;
}) {
  const parsed = menuDetailsInput.safeParse(service?.menu_details);
  const details = parsed.success ? parsed.data : null;
  return <ActionForm action={saveService.bind(null, variation ? null : service?.id ?? null)} resetOnSuccess={!service || variation}>
    {(state, pending) => <>
      <fieldset className="fv-fieldset fv-form-grid"><legend>Service basics</legend>
        <Field label="Service name" name="name" state={state} required maxLength={100} defaultValue={service?.name ?? template?.name} />
        {variation && <Field label="Size or length" name="variation" required maxLength={65} placeholder="Waist length" state={state} />}
        <Field label="Total price (USD)" name="total" inputMode="decimal" required state={state}
          defaultValue={service ? ((service.labor_cents + service.materials_cents) / 100).toFixed(2) : undefined} />
        <DurationFields value={service?.duration_minutes ?? template?.duration} />
      </fieldset>
      <details>
        <summary>Details and advanced options</summary>
        <div className="fv-stack fv-details-body">
          <TextAreaField label="Description" name="description" state={state} maxLength={1200} rows={2} defaultValue={details?.notes ?? service?.description} />
          <div className="fv-form-grid">
            <SelectField label="Category" name="category" state={state} defaultValue={details?.category ?? template?.specialty ?? ""}>
              <option value="">Uncategorized</option>
              {Object.entries(specialtyOptions).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </SelectField>
            {!variation && <SelectField label="Booking mode" name="booking_mode" state={state} defaultValue={service?.booking_mode ?? "request"}>
              <option value="request">Request to book</option><option value="instant">Instant booking</option>
            </SelectField>}
            <SelectField label="Status" name="active" state={state} defaultValue={String(variation ? false : service?.active ?? true)}>
              <option value="true">Active</option><option value="false">Inactive</option>
            </SelectField>
            <Field label="Menu position" name="display_order" type="number" min={1} max={10000}
              state={state} defaultValue={variation ? undefined : service?.display_order ?? undefined} hint="Lower numbers appear first." />
            <Field label="Buffer after appointment (minutes)" name="buffer_minutes" type="number" min={0} max={180}
              required state={state} defaultValue={service?.buffer_minutes ?? template?.buffer ?? 0} />
            <Field label="Materials within total (USD)" name="materials_cents" inputMode="decimal" state={state}
              hint="The rest of the total is labor." defaultValue={((service?.materials_cents ?? 0) / 100).toFixed(2)} />
          </div>
          <fieldset className="fv-fieldset fv-stack"><legend>Client preparation and requirements</legend>
          <TextAreaField label="Client preparation" name="preparation" state={state} maxLength={350} rows={2}
            defaultValue={details?.preparation} hint="Shown in the description before clients request the service." />
          <TextAreaField label="Booking restrictions" name="bookingRestrictions" state={state} maxLength={350} rows={2}
            defaultValue={details?.bookingRestrictions} hint="Tell clients about any service-specific requirements." />
          </fieldset>
          {(template?.braid || details?.size || details?.length || details?.hair) && <div className="fv-form-grid">
            <SelectField label="Braid size" name="size" state={state} defaultValue={details?.size ?? ""}>
              <option value="">Select size</option>{braidSizes.map(option => <option key={option}>{option}</option>)}
            </SelectField>
            <SelectField label="Braid length" name="length" state={state} defaultValue={details?.length ?? ""}>
              <option value="">Select length</option>{braidLengths.map(option => <option key={option}>{option}</option>)}
            </SelectField>
            <SelectField label="Hair inclusion" name="hair" state={state} defaultValue={details?.hair ?? ""}>
              <option value="">Select hair inclusion</option>{hairOptions.map(option => <option key={option}>{option}</option>)}
            </SelectField>
          </div>}
          <fieldset className="fv-fieldset fv-stack"><legend>Add-ons described in the listing</legend>
            <TextAreaField label="Add-on (optional)" name="addOn" state={state} maxLength={160} rows={3}
              defaultValue={details?.addOn} hint="Enter one add-on per line." />
            <SelectField label="How to price the add-on" name="addOnMode" state={state} defaultValue={details?.addOnMode ?? "quote"}>
              <option value="quote">Confirm price and duration in the quote</option>
              <option value="included">Included in the price and duration above</option>
            </SelectField>
          </fieldset>
        </div>
      </details>
      {addons.length > 0 && <details>
        <summary>{details?.addonIds?.length ? `Add-ons (${details.addonIds.length} attached)` : "Attach add-ons"}</summary>
        <div className="fv-stack fv-details-body">{addons.map(item => <label className="fv-check" key={item.id}>
          <input type="checkbox" name="addon" value={item.id} defaultChecked={details?.addonIds?.includes(item.id)} />
          {item.name} · {money(item.price_cents)} · {duration(item.duration_minutes)}
        </label>)}</div>
      </details>}
      {addons.length > 0 && <details>
        <summary>Option groups</summary>
        <div className="fv-stack fv-details-body">
          {[...(details?.optionGroups ?? []), undefined].map((group, index) => <fieldset key={index} className="fv-fieldset fv-stack">
            <legend>{group?.name ?? "Add a group"}</legend>
            <Field label="Group name" name="group-name" state={state} defaultValue={group?.name} maxLength={60}
              hint="Clear the name to remove this group." />
            <div className="fv-form-grid">
              <Field label="Minimum selections" name={`group-min-${index}`} type="number" min={0} max={12}
                state={state} defaultValue={group?.min ?? 0} />
              <Field label="Maximum selections" name={`group-max-${index}`} type="number" min={1} max={12}
                state={state} defaultValue={group?.max ?? 1} />
            </div>
            <label className="fv-field">Group options
              <select name={`group-option-${index}`} multiple defaultValue={group?.ids ?? []}>
                {addons.map(addon => <option value={addon.id} key={addon.id}>{addon.name}</option>)}
              </select>
            </label>
          </fieldset>)}
        </div>
      </details>}
      <Submit pending={pending}>{variation ? "Create variation" : service ? "Save service" : "Add service"}</Submit>
    </>}
  </ActionForm>;
}

function AddOnEditor({ item }: { item?: AddOn }) {
  return <ActionForm action={saveAddOn.bind(null, item?.id ?? null)} resetOnSuccess={!item}>
    {(state, pending) => <>
      <div className="fv-form-grid">
        <Field label="Add-on name" name="name" state={state} required maxLength={100} defaultValue={item?.name} />
        <Field label="Add-on price (USD)" name="price_cents" inputMode="decimal" state={state} required
          defaultValue={item ? (item.price_cents / 100).toFixed(2) : undefined} />
        <DurationFields value={item?.duration_minutes ?? 0} />
      </div>
      <Submit pending={pending}>{item ? "Save add-on" : "Create add-on"}</Submit>
    </>}
  </ActionForm>;
}

export function ServiceImport() {
  const [state, action, pending] = useActionState(importServices, { message: "" });
  const services = state.preview?.filter(service => !service.duplicate) ?? [];
  return <div className="fv-stack">
    <form className="fv-stack" action={action}>
      <p className="fv-muted">Upload a CSV with the columns <code>name,price,duration_minutes</code>. Prices are in USD.</p>
      <Field label="Service CSV" name="menu" type="file" accept=".csv,text/csv" required />
      <Submit pending={pending}>Preview services</Submit>
    </form>
    {state.preview && <section className="fv-stack" aria-label="Service import preview">
      <h3>Review services</h3>
      <ul className="fv-records">{state.preview.map((service, index) => <li key={index}>
        <span>{service.name}</span>
        <span>{money(service.cents)} · {duration(service.minutes)}{service.duplicate ? " · Duplicate, will be skipped" : ""}</span>
      </li>)}</ul>
      <form className="fv-stack" action={action}>
        <input type="hidden" name="confirmed-services" value={JSON.stringify(services)} />
        <Submit pending={pending || services.length === 0}>Import {services.length} {services.length === 1 ? "service" : "services"}</Submit>
      </form>
    </section>}
    {state.message && <p role="status" className={state.ok ? "fv-feedback fv-success" : "fv-feedback fv-error"}>{state.message}</p>}
  </div>;
}

export function MenuEditor({ specialty, services, addons, start = "fresh" }: {
  specialty: string | null; services: Service[]; addons: AddOn[]; start?: "fresh" | "import";
}) {
  const bulkForm = useId();
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [allSpecialties, setAllSpecialties] = useState(false);
  const [template, setTemplate] = useState<ServiceTemplate>();
  const [bulk, setBulk] = useState("activate");
  const templates = serviceTemplates.filter(item => (allSpecialties || !specialty || specialty === "other" || item.specialty === specialty)
    && item.name.toLowerCase().includes(query.trim().toLowerCase()));

  return <>
    <section id="add-service" aria-labelledby="quick-add-title" className="fv-card fv-stack">
      <SectionHeading title="Quick add" id="quick-add-title" />
      <details>
        <summary>Browse service templates</summary>
        <div className="fv-stack fv-details-body">
          <label className="fv-field" htmlFor={searchId}>Search templates
            <input id={searchId} type="search" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          {specialty && specialty !== "other" && <label className="fv-check">
            <input type="checkbox" checked={allSpecialties} onChange={event => setAllSpecialties(event.target.checked)} /> Search all specialties
          </label>}
          <div className="fv-actions">
            {templates.map(item => <button className="fv-action fv-action--secondary" key={item.id} type="button" aria-pressed={template?.id === item.id}
              onClick={() => setTemplate(item)}>{item.name}{allSpecialties && ` · ${specialtyOptions[item.specialty]}`}</button>)}
          </div>
          {!templates.length && <p>No matching templates.</p>}
          {template && <button className="fv-action fv-action--secondary" type="button" onClick={() => setTemplate(undefined)}>Clear template</button>}
        </div>
      </details>
      <ServiceEditor key={template?.id ?? "blank"} template={template} addons={addons} />
      <details open={start === "import" || undefined}><summary>Import services from CSV</summary><div className="fv-details-body"><ServiceImport /></div></details>
    </section>
    <section className="fv-card fv-stack">
      <SectionHeading title="Your menu" />
      {!services.length ? <p>Your service menu is empty.</p> : <>
        <ActionForm action={bulkServices} id={bulkForm}>
          {(state, pending) => <div className="fv-actions">
            <fieldset className="fv-bulk">
              <legend>Bulk edits</legend>
              <SelectField label="Change selected services" name="operation" state={state} value={bulk} onChange={event => setBulk(event.target.value)}>
                <option value="activate">Activate</option><option value="deactivate">Deactivate</option>
                <option value="duration">Set duration</option><option value="buffer">Set buffer</option>
              </SelectField>
              {(bulk === "duration" || bulk === "buffer") && <DurationFields key={bulk} value={bulk === "buffer" ? 0 : 60} />}
              <Submit pending={pending} className="fv-action fv-action--secondary">Apply to selected</Submit>
            </fieldset>
          </div>}
        </ActionForm>
        <ul className="fv-records fv-service-menu">
          {services.map(service => <li key={service.id}>
            <article className="fv-stack" aria-label={service.name}>
              <div className="fv-page-heading">
                <label className="fv-check">
                  <input form={bulkForm} type="checkbox" name="selected" value={service.id} aria-label={`Select ${service.name}`} />
                  <strong>{service.name}</strong>
                </label>
                <span className="fv-muted">{money(service.labor_cents + service.materials_cents)} · {duration(service.duration_minutes)} · {service.active ? "Active" : "Inactive"}</span>
              </div>
              <details><summary>Edit service</summary><div className="fv-details-body"><ServiceEditor service={service} addons={addons} /></div></details>
              <details><summary>Add size or length variation</summary><div className="fv-details-body"><ServiceEditor variation service={service} addons={addons} /></div></details>
              <ActionForm action={duplicateService.bind(null, service.id)}>
                {(_, pending) => <Submit className="fv-action fv-action--secondary" pending={pending}>Duplicate</Submit>}
              </ActionForm>
              <DeleteServiceForm service={service} />
            </article>
          </li>)}
        </ul>
      </>}
    </section>
    <section className="fv-card fv-stack">
      <SectionHeading title="Reusable add-ons" />
      <p className="fv-muted">Attach an add-on to any service. Customers can include it in their request, and you confirm the final price and time in the quote.</p>
      {addons.map(item => <details key={item.id}><summary>{item.name} · {money(item.price_cents)} · {duration(item.duration_minutes)}</summary>
        <div className="fv-details-body"><AddOnEditor item={item} /></div>
      </details>)}
      <details><summary>New add-on</summary><div className="fv-details-body"><AddOnEditor /></div></details>
    </section>
  </>;
}
