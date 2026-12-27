"use client";

import { useState } from "react";
import { saveScheduleTimezone, saveTimeOff, saveWeeklyHours } from "@/app/pro/scheduling-actions";
import { ActionForm, Field, SelectField, Submit } from "./favored/forms-core";

type Rule = { weekday: number; opens: number; closes: number };
type Period = { id: number; opens: string; closes: string; next: boolean };
const days = [
  { weekday: 1, name: "Monday" }, { weekday: 2, name: "Tuesday" }, { weekday: 3, name: "Wednesday" },
  { weekday: 4, name: "Thursday" }, { weekday: 5, name: "Friday" }, { weekday: 6, name: "Saturday" },
  { weekday: 0, name: "Sunday" },
];

function clock(minutes: number) {
  return `${String(Math.floor((minutes % 1440) / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function minuteValue(time: string) {
  if (!/^\d{2}:\d{2}$/.test(time)) return NaN;
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

export function WeeklyHours({ rules, timezone }: { rules: Rule[]; timezone: string }) {
  const [schedule, setSchedule] = useState(() => days.map(({ weekday }) => {
    const periods = rules.map((rule, id) => ({ ...rule, id })).filter(rule => rule.weekday === weekday)
      .map(rule => ({ id: rule.id, opens: clock(rule.opens), closes: clock(rule.closes), next: rule.closes >= 1440 }));
    return { open: periods.length > 0, periods: periods.length ? periods : [{ id: weekday, opens: "09:00", closes: "17:00", next: false }] };
  }));
  const [nextId, setNextId] = useState(rules.length + 7);
  const [source, setSource] = useState(0);
  const [targets, setTargets] = useState<number[]>([]);
  const [message, setMessage] = useState("");
  const windows = schedule.flatMap(({ open, periods }, index) => open ? periods.map(period => ({
    weekday: days[index].weekday, opens: minuteValue(period.opens), closes: minuteValue(period.closes) + (period.next ? 1440 : 0),
  })) : []);

  function updatePeriod(index: number, id: number, update: Partial<Period>) {
    setSchedule(previous => previous.map((day, row) => row === index
      ? { ...day, periods: day.periods.map(period => period.id === id ? { ...period, ...update } : period) } : day));
  }

  function split(index: number, period: Period) {
    const start = minuteValue(period.opens);
    const end = minuteValue(period.closes) + (period.next ? 1440 : 0);
    const middle = Math.floor((start + end - 30) / 2);
    if (!Number.isFinite(middle) || end - start <= 30 || middle + 30 >= 1440) {
      setMessage("Enter a longer work period with a break before midnight, or add another work period manually.");
      return;
    }
    setSchedule(previous => previous.map((day, row) => row === index ? {
      ...day, periods: day.periods.flatMap(item => item.id === period.id ? [
        { ...item, closes: clock(middle), next: false }, { ...item, id: nextId, opens: clock(middle + 30) },
      ] : [item]),
    } : day));
    setNextId(nextId + 1);
    setMessage("Added a 30-minute break between the two work periods. Edit either time before saving.");
  }

  function copy(indices: number[]) {
    setSchedule(previous => previous.map((day, index) => indices.includes(index) ? previous[source] : day));
    setMessage(indices.length ? "Hours copied. Save weekly hours to apply them." : "Choose at least one other day.");
  }

  return <ActionForm action={saveWeeklyHours.bind(null, rules, timezone)}>
    {(_, pending) => <>
      <input type="hidden" name="windows" value={JSON.stringify(windows)} />
      <div className="fv-week">
        {days.map(({ name, weekday }, index) => {
          const day = schedule[index];
          return <fieldset className="fv-day fv-stack" key={weekday}>
            <legend>{name}</legend>
            <label className="fv-check">
              <input type="checkbox" checked={day.open} aria-label={`${name} open`}
                onChange={event => setSchedule(previous => previous.map((item, row) => row === index ? { ...item, open: event.target.checked } : item))} />
              {day.open ? "Open" : "Closed"}
            </label>
            {day.open && day.periods.map((period, periodIndex) => <div key={period.id} className="fv-period">
              {periodIndex > 0 && <p className="fv-muted fv-small">After break</p>}
              <label className="fv-field">Opens<input type="time" required value={period.opens} aria-label={`${name} opens ${periodIndex + 1}`}
                onChange={event => updatePeriod(index, period.id, { opens: event.target.value })} /></label>
              <label className="fv-field">Closes<input type="time" required value={period.closes} aria-label={`${name} closes ${periodIndex + 1}`}
                onChange={event => updatePeriod(index, period.id, { closes: event.target.value })} /></label>
              <label className="fv-check fv-small"><input type="checkbox" checked={period.next}
                onChange={event => updatePeriod(index, period.id, { next: event.target.checked })} /> Next day</label>
              {day.periods.length < 10 && <button type="button" className="fv-text-button" onClick={() => split(index, period)}>Add a break</button>}
              {day.periods.length > 1 && <button type="button" className="fv-text-button" onClick={() => setSchedule(previous => previous.map(
                (item, row) => row === index ? { ...item, periods: item.periods.filter(window => window.id !== period.id) } : item,
              ))}>Remove period</button>}
            </div>)}
            {day.open && day.periods.length < 10 && <button className="fv-text-button" type="button" onClick={() => {
              setSchedule(previous => previous.map((item, row) => row === index ? {
                ...item, periods: [...item.periods, { id: nextId, opens: "13:00", closes: "17:00", next: false }],
              } : item));
              setNextId(nextId + 1);
            }}>Add work period</button>}
          </fieldset>;
        })}
      </div>
      <div className="fv-schedule-copy fv-stack" role="group" aria-label="Copy schedule hours">
        <label className="fv-field">Copy from
          <select value={source} onChange={event => setSource(Number(event.target.value))}>
            {days.map(({ name }, index) => <option key={name} value={index}>{name}</option>)}
          </select>
        </label>
        <div className="fv-actions">
          <button className="fv-action fv-action--secondary" type="button" onClick={() => copy([0, 1, 2, 3, 4].filter(index => index !== source))}>Apply to weekdays</button>
        </div>
        <details><summary>Copy to other days</summary><div className="fv-stack fv-details-body">
          <div className="fv-actions">{days.map(({ name }, index) => index === source ? null :
            <label className="fv-check" key={name}><input type="checkbox" checked={targets.includes(index)} onChange={event =>
              setTargets(previous => event.target.checked ? [...previous, index] : previous.filter(day => day !== index))} />{name}</label>)}</div>
          <button className="fv-action fv-action--secondary" type="button" onClick={() => copy(targets.filter(index => index !== source))}>Copy to selected days</button>
        </div></details>
        {message && <p role="status">{message}</p>}
      </div>
      <Submit pending={pending}>Save weekly hours</Submit>
    </>}
  </ActionForm>;
}

export function ScheduleTimezone({ timezone, suggested, timezones }: { timezone: string; suggested: string | null; timezones: string[] }) {
  return <ActionForm action={saveScheduleTimezone}>
    {(state, pending) => <>
      <input type="hidden" name="previous" value={timezone} />
      <SelectField label="Time zone for your schedule" name="timezone" defaultValue={suggested ?? timezone} state={state}>
        {timezones.map(zone => <option value={zone} key={zone}>{zone.replaceAll("_", " ")}</option>)}
      </SelectField>
      <label className="fv-check"><input type="checkbox" name="confirm" required />
        Use the selected time zone for future availability. Keep existing bookings at their booked times.
      </label>
      <Submit className="fv-action fv-action--secondary" pending={pending}>Save time zone</Submit>
    </>}
  </ActionForm>;
}

export function TimeOff({ today, timezone }: { today: string; timezone: string }) {
  return <ActionForm action={saveTimeOff.bind(null, timezone)} resetOnSuccess>
    {(state, pending) => <>
      <div className="fv-form-grid">
        <Field label="First day off" name="first_day" type="date" min={today} required state={state} />
        <Field label="Last day off" name="last_day" type="date" min={today} required state={state} />
      </div>
      <p className="fv-muted fv-small">These dates will be closed for new requests, replacing any hours already set for them. Existing appointments keep their booked times.</p>
      <Submit pending={pending}>Block dates</Submit>
    </>}
  </ActionForm>;
}
