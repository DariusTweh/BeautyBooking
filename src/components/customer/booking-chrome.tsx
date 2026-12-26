"use client";

// Adapted from the progress indicator and summary in Aveeya's BookingWizard.tsx.
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { addDays } from "@/lib/booking-format";
import styles from "./booking-chrome.module.css";

export function BookingProgress({ steps, active, paths }: { steps: string[]; active: number; paths: string[] }) {
  return <ol className={styles.progress} aria-label="Booking progress">
    {steps.map((step, index) => <li key={step} aria-current={index === active ? "step" : undefined} data-complete={index < active}>
      <span className={styles.track} aria-hidden="true" />
      {index < active ? <Link href={paths[index]}>{step}</Link> : <span>{step}</span>}
    </li>)}
  </ol>;
}

export function AppointmentSummary({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <aside className={styles.summary} aria-label="Your appointment" data-open={open}>
    <h2>Your appointment</h2>
    <button type="button" className={styles.mobileToggle} aria-expanded={open} aria-controls="appointment-summary"
      onClick={() => setOpen(value => !value)}>Your appointment <span aria-hidden="true">{open ? "−" : "+"}</span></button>
    <div className={styles.body} id="appointment-summary">{children}</div>
  </aside>;
}


// Date cells adapt Aveeya’s date picker layout. Availability loads after the date is submitted.
export function BookingDateField({ initial, min, max }: { initial: string; min: string; max: string }) {
  const [day, setDay] = useState(initial);
  const dates = Array.from({ length: 7 }, (_, index) => addDays(min, index));
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" });
  const monthYear = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });

  return <div className="field">
    <label htmlFor="booking-date">Appointment date</label>
    <div className={styles.dateGrid} role="group" aria-label="Upcoming dates">
      {dates.map(date => <button type="button" key={date} aria-pressed={date === day}
        onClick={() => setDay(date)}>
        <span>{weekday.format(new Date(date))}</span><strong>{Number(date.slice(-2))}</strong>
        <span className={styles.srOnly}>{monthYear.format(new Date(date))}</span>
      </button>)}
    </div>
    <input id="booking-date" type="date" name="date" min={min} max={max} value={day}
      onChange={event => setDay(event.target.value)} required />
  </div>;
}
