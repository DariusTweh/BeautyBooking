"use client";

import { useState } from "react";
import { linkStylistClient, saveStylistClient, writeManualAppointment } from "@/app/pro/manual-actions";
import type { Tables } from "@/lib/database.types";
import { ActionForm, Field, SelectField, Submit, TextAreaField } from "./favored/forms-core";

type Client = Tables<"stylist_clients">;
type Service = Pick<Tables<"services">, "id" | "name" | "duration_minutes" | "labor_cents" | "materials_cents">;

export function StylistClientForm({ record, next = "directory" }: { record?: Client; next?: "directory" | "manual" }) {
  return <ActionForm action={saveStylistClient.bind(null, record?.id ?? null, next)}>
    {(state, pending) => <>
      <div className="fv-form-grid">
        <Field label="Client name" name="name" required maxLength={120} state={state} defaultValue={record?.name} />
        <Field label="Email" name="email" type="email" maxLength={254} state={state} defaultValue={record?.email ?? ""} />
        <Field label="Phone" name="phone" type="tel" maxLength={40} state={state} defaultValue={record?.phone ?? ""} />
        <SelectField label="Contact preference" name="contact_preference" state={state} defaultValue={record?.contact_preference ?? "none"}>
          <option value="none">Unspecified</option><option value="email">Email</option><option value="phone">Phone</option><option value="whatsapp">WhatsApp</option>
        </SelectField>
      </div>
      <TextAreaField label="Private stylist notes" name="private_notes" maxLength={2000} rows={3} state={state} defaultValue={record?.private_notes} />
      <Submit pending={pending}>{record ? "Save client" : "Add client"}</Submit>
    </>}
  </ActionForm>;
}

function AppointmentTime({ timezone, start }: { timezone: string; start?: string }) {
  return <>
    <Field label="Appointment start" name="start" type="datetime-local" step={900} defaultValue={start} required hint={timezone} />
    <details><summary>Repeated time during daylight saving change</summary>
      <SelectField label="Which occurrence?" name="occurrence">
        <option value="first">First or only occurrence</option><option value="second">Second occurrence</option>
      </SelectField>
    </details>
  </>;
}

export function NewManualAppointment({ id, timezone, services, clients, selected }: {
  id: string; timezone: string; services: Service[]; clients: Pick<Client, "id" | "name">[]; selected?: string;
}) {
  const [serviceId, setService] = useState(services[0]?.id);
  const service = services.find(row => row.id === serviceId);
  return <ActionForm action={writeManualAppointment.bind(null, id, "create", timezone)}>
    {(state, pending) => <>
      <div className="fv-form-grid">
        <SelectField label="Client" name="client" required defaultValue={selected ?? ""} state={state}>
          <option value="">Choose a client</option>{clients.map(client => <option key={client.id} value={client.id}>{client.name}</option>)}
        </SelectField>
        <SelectField label="Service" name="service" value={serviceId} onChange={event => setService(event.target.value)} required state={state}>
          {services.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </SelectField>
        <Field key={`${serviceId}-duration`} label="Duration in minutes" name="minutes" type="number" min={5} max={1440} required
          state={state} defaultValue={service?.duration_minutes} />
        <Field key={`${serviceId}-price`} label="Agreed price (USD)" name="price_cents" inputMode="decimal" required state={state}
          defaultValue={service ? ((service.labor_cents + service.materials_cents) / 100).toFixed(2) : ""} />
        <Field label="Requested deposit (USD)" name="deposit_cents" defaultValue="0.00" inputMode="decimal" required state={state}
          hint="For your records. This form does not collect payment." />
      </div>
      <AppointmentTime timezone={timezone} />
      <Submit pending={pending}>Add appointment</Submit>
    </>}
  </ActionForm>;
}

export function ManualAppointmentControls({ item, timezone, start, hasStarted }: {
  item: Tables<"manual_appointments">; timezone: string; start: string; hasStarted: boolean;
}) {
  return <>
    {item.status !== "cancelled" && <details>
      <summary>Record external payment</summary>
      <div className="fv-details-body">
        <ActionForm action={writeManualAppointment.bind(null, item.id, "capture_external", timezone)}>
          {(state, pending) => <>
            <Field label="Total paid outside Favored (USD)" name="external_paid_cents" required inputMode="decimal"
              defaultValue={(item.external_paid_cents / 100).toFixed(2)} state={state} />
            <Submit pending={pending}>Save external payment</Submit>
          </>}
        </ActionForm>
      </div>
    </details>}
    {item.status === "scheduled" && <>
      <details><summary>Reschedule appointment</summary><div className="fv-details-body">
        <ActionForm action={writeManualAppointment.bind(null, item.id, "reschedule", timezone)}>
          {(_, pending) => <><AppointmentTime timezone={timezone} start={start} /><Submit pending={pending}>Save new time</Submit></>}
        </ActionForm>
      </div></details>
      {hasStarted && <div className="fv-actions">
        <ActionForm action={writeManualAppointment.bind(null, item.id, "complete", timezone)}>
          {(_, pending) => <Submit pending={pending}>Complete appointment</Submit>}
        </ActionForm>
        <ActionForm action={writeManualAppointment.bind(null, item.id, "no_show", timezone)}>
          {(_, pending) => <Submit className="fv-action fv-action--secondary" pending={pending}>Record no-show</Submit>}
        </ActionForm>
      </div>}
      <details><summary>Cancel appointment</summary><div className="fv-details-body">
        <ActionForm action={writeManualAppointment.bind(null, item.id, "cancel", timezone)}>
          {(_, pending) => <><p>This releases the calendar time.</p><Submit className="fv-action fv-action--secondary" pending={pending}>Confirm cancellation</Submit></>}
        </ActionForm>
      </div></details>
    </>}
  </>;
}

export function LinkClientForm({ booking, clients }: { booking: string; clients: Pick<Client,"id" | "name">[] }) {
  return <ActionForm action={linkStylistClient.bind(null, booking)}>
    {(state, pending) => <>
      <SelectField label="Client record" name="client" required state={state} defaultValue="">
        <option value="">Choose a client</option>
        {clients.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SelectField>
      <Submit pending={pending}>Link booking history</Submit>
    </>}
  </ActionForm>;
}
