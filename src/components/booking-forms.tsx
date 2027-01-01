"use client";

import { LegalConsent } from "@/components/legal-consent";
import { useId } from "react";
import { acceptBookingQuote, changeBooking, makeBookingRequest, offerBookingQuote, openInvitation } from "@/app/booking-actions";
import { slotTime } from "@/lib/booking-format";
import type { Tables } from "@/lib/database.types";
import { ActionForm, Field, Submit, TextAreaField } from "./forms";
import styles from "./customer-booking.module.css";

type Slots = { starts_at: string }[];

function SlotChoice({ slots, timezone, selected, error }: {
  slots: Slots; timezone: string; selected?: string; error?: string;
}) {
  const errorId = useId();
  return (
    <fieldset className="slot-fieldset" aria-describedby={error ? errorId : undefined}>
      <legend>Appointment time</legend>
      <div className="slot-grid">
        {slots.map(({ starts_at }) => <label key={starts_at} className="slot-choice">
          <input required type="radio" name="starts" value={starts_at} defaultChecked={starts_at === selected} />
          <span>{slotTime(starts_at, timezone)}</span>
        </label>)}
      </div>
      {error && <p id={errorId} className="field-error small">{error}</p>}
    </fieldset>
  );
}

export function RequestForm({ slug, service, requestKey, privateLink, slots, timezone, selected, extras = [], notesLimit = 1200 }: {
  slug: string; service: string; requestKey: string; privateLink: boolean; slots: Slots; timezone: string;
  selected?: string; extras?: string[]; notesLimit?: number;
}) {
  return <ActionForm action={makeBookingRequest.bind(null, slug, service, requestKey, privateLink)}>
    {(state, pending) => <>
      {extras.map(extra => <input key={extra} type="hidden" name="extra" value={extra} />)}
      <SlotChoice slots={slots} timezone={timezone} selected={selected} error={state.fields?.starts?.[0]} />
      <TextAreaField label="Notes for your professional (optional)" name="intake" rows={3} maxLength={notesLimit}
        placeholder="Desired style, length, or materials you’re bringing" state={state} />
      <p className="small muted">You can share inspiration photos in your private booking messages after sending the request.</p>
      <div className={styles.stepAction}><Submit pending={pending}>Request appointment</Submit></div>
    </>}
  </ActionForm>;
}

export function QuoteOfferForm({ request, quote, reschedule, mobile, duration, slots, timezone, operationId, amendmentAddon }: {
  request: Tables<"booking_requests">; quote?: Tables<"booking_quotes">; reschedule: boolean; mobile: boolean; duration: number;
  slots: Slots; timezone: string; operationId: string; amendmentAddon?: string;
}) {
  const defaultStart = new Date(quote?.starts_at ?? request.requested_start).getTime();
  const selected = slots.find(({ starts_at }) => new Date(starts_at).getTime() === defaultStart)?.starts_at;
  const values = quote ?? request;
  return <ActionForm key={operationId} action={offerBookingQuote.bind(null, request.id, operationId)}>
    {(state, pending) => <>
      <SlotChoice slots={slots} timezone={timezone} selected={reschedule ? undefined : selected} error={state.fields?.starts?.[0]} />
      <input type="hidden" name="duration" value={duration} />
      {reschedule ? <>
        {amendmentAddon && <input type="hidden" name="amendment-addon" value={amendmentAddon} />}
        <input type="hidden" name="labor" value={(values.labor_cents / 100).toFixed(2)} />
        <input type="hidden" name="materials" value={(values.materials_cents / 100).toFixed(2)} />
      </> : <>
        <div className="form-grid">
          <Field label="Quoted labor price (USD)" name="labor" inputMode="decimal" required state={state}
            defaultValue={(values.labor_cents / 100).toFixed(2)} />
          <Field label="Quoted materials price (USD)" name="materials" inputMode="decimal" required state={state}
            defaultValue={(values.materials_cents / 100).toFixed(2)} />
        </div>
        {mobile ? <p className="muted">Arrange the customer’s appointment address in private booking messages.</p>
          : <label className="check-label"><input type="checkbox" name="share" defaultChecked={quote?.share_address} />
            Share the saved appointment address after confirmation
          </label>}
      </>}
      <Submit pending={pending}>{reschedule ? "Offer alternate time" : "Send quote and hold time"}</Submit>
    </>}
  </ActionForm>;
}

export function AcceptQuoteForm({ request, quote, reschedule, amended }: { request: string; quote: string; reschedule: boolean; amended?: boolean }) {
  return <ActionForm action={acceptBookingQuote.bind(null, request, quote)}>
    {(_, pending) => <>
      <LegalConsent scope="individual" />
      <label className="fv-check"><input type="checkbox" name="quote-consent" required />I accept the appointment terms shown above.</label>
      {amended && <label className="fv-check"><input type="checkbox" name="amendment-consent" required />I accept the revised service price and the new time.</label>}
      <Submit pending={pending}>{amended ? "Accept new time and price" : reschedule ? "Accept alternate time" : "Accept quote and confirm"}</Submit>
    </>}
  </ActionForm>;
}

export function BookingCommand({ id, command, label, version, reason = false }: {
  id: string; command: string; label: string; version?: string; reason?: boolean;
}) {
  return <ActionForm action={changeBooking.bind(null, id, command, version)}>
    {(state, pending) => <>
      {reason && <TextAreaField label="Reason (optional)" name="reason" maxLength={500} rows={2} state={state} />}
      <Submit pending={pending} className="button secondary">{label}</Submit>
    </>}
  </ActionForm>;
}

export function RedeemInviteForm({ token }: { token: string }) {
  return <ActionForm action={openInvitation.bind(null, token)}>
    {(_, pending) => <Submit pending={pending}>Open invitation</Submit>}
  </ActionForm>;
}
