"use client";

import { useActionState } from "react";
import Link from "next/link";
import { z } from "zod";
import { Field, Submit } from "@/components/favored/forms-core";
import { SectionHeading } from "@/components/favored/ui";
import { bookingTime } from "@/lib/booking-format";
import { money } from "@/lib/format";
import { lookupDirectory } from "./actions";

const caseItem = z.object({ id: z.uuid(), kind: z.string(), status: z.string() });
const stylistRecords = z.array(z.object({
  id: z.uuid(), name: z.string(), professionalName: z.string(), location: z.string(), status: z.string(),
  setupStep: z.number().nullable(), visibility: z.string(), activeServices: z.number(),
  hasPolicy: z.boolean(), weeklyAvailability: z.boolean(), sandboxMerchantLinked: z.boolean(), identityVerified: z.boolean(),
  appointments: z.array(z.object({ id: z.uuid(), service: z.string(), status: z.string(), requested: z.string() })).nullable(),
  cases: z.array(caseItem).nullable(),
}));
const customerRecord = z.object({
  appointments: z.array(z.object({ id: z.uuid(), service: z.string(), stylist: z.string(), status: z.string(),
    starts: z.string(), accepted_policy: z.boolean() })),
  cases: z.array(caseItem),
  qualifyingVisits: z.number(), rewardState: z.string(),
  sandboxPayments: z.array(z.object({ id: z.string(), phase: z.string(), disposition: z.string(), gross: z.number(), refunded: z.number() })).nullable(),
});

function label(value: string) { return value.replaceAll("_", " "); }

function Cases({ cases }: { cases: z.infer<typeof caseItem>[] }) {
  return <div className="fv-stack"><h3>Support cases</h3>
    {cases.length ? <ul className="fv-records">{cases.map(item => <li key={item.id}>
      <Link href={`/admin/cases/${item.id}`}>{label(item.kind)} · {label(item.status)}</Link>
    </li>)}</ul> : <p className="fv-muted">No support cases.</p>}
  </div>;
}

export function DirectoryLookup({ scope }: { scope: "stylist" | "customer" }) {
  const [state, action, pending] = useActionState(lookupDirectory.bind(null, scope), {});
  const stylists = scope === "stylist" ? stylistRecords.safeParse(state.result).data : undefined;
  const customer = scope === "customer" ? customerRecord.safeParse(state.result).data : undefined;
  const stylistsScope = scope === "stylist";
  return <section className="fv-card fv-stack" aria-labelledby={`directory-${scope}`}>
    <SectionHeading title={stylistsScope ? "Find a stylist" : "Find a customer"} id={`directory-${scope}`} />
    <form className="fv-stack" action={action}>
      <Field name="lookup" label={stylistsScope ? "Business or professional name" : "Customer email"} required
        type={stylistsScope ? "search" : "email"} maxLength={stylistsScope ? 100 : 254} />
      <div><Submit pending={pending}>{stylistsScope ? "Find stylist" : "Find customer"}</Submit></div>
    </form>
    {state.message && <p role="status">{state.message}</p>}
    {stylists?.map(item => <details className="fv-card" key={item.id}>
      <summary>{item.name} · {item.professionalName} · {item.location}</summary>
      <div className="fv-stack fv-details-body">
        <p className="capitalize">{label(item.status)}</p>
        <dl className="fv-metrics">
          <div><dt>Guided setup</dt><dd>{item.status === "published" ? "Published" : item.setupStep ? `Step ${item.setupStep}` : "No setup step"}</dd></div>
          <div><dt>Booking visibility</dt><dd>{label(item.visibility)}</dd></div>
          <div><dt>Active services</dt><dd>{item.activeServices}</dd></div>
          <div><dt>Business policy</dt><dd>{item.hasPolicy ? "Published" : "Unpublished"}</dd></div>
          <div><dt>Weekly availability</dt><dd>{item.weeklyAvailability ? "Configured" : "Unconfigured"}</dd></div>
          <div><dt>Sandbox merchant association</dt><dd>{item.sandboxMerchantLinked ? "Linked" : "Unlinked"}</dd></div>
          <div><dt>Identity</dt><dd>{item.identityVerified ? "Verified" : "Verification outstanding"}</dd></div>
        </dl>
        {item.appointments && <div className="fv-stack"><h3>Recent appointment requests</h3>
          {item.appointments.length ? <ul className="fv-records">{item.appointments.map(row => <li key={row.id}>
            <span>{row.service} · {label(row.status)}</span><time dateTime={row.requested}>{bookingTime(row.requested, "UTC")}</time>
          </li>)}</ul> : <p className="fv-muted">No appointment requests.</p>}
        </div>}
        {item.cases && <Cases cases={item.cases} />}
      </div>
    </details>)}
    {customer && <>
      <h3>Appointment history</h3>
      {customer.appointments.length ? <ul className="fv-records">{customer.appointments.map(row => <li key={row.id}>
        <span>{row.service} · {row.stylist} · {label(row.status)}{row.accepted_policy && " · Policy accepted"}</span>
        <time dateTime={row.starts}>{bookingTime(row.starts, "UTC")}</time>
      </li>)}</ul> : <p className="fv-muted">No appointments.</p>}
      <h3>Welcome reward</h3>
      <p>{customer.qualifyingVisits} of 5 qualifying visits · {label(customer.rewardState)}</p>
      <Cases cases={customer.cases} />
      {customer.sandboxPayments && <div className="fv-stack"><h3>Sandbox payments</h3>
        {customer.sandboxPayments.length ? <ul className="fv-records">{customer.sandboxPayments.map(row => <li key={row.id}>
          <div><strong>{label(row.phase)} · {money(row.gross)}</strong>
            <p className="fv-small">{row.id} · {label(row.disposition)}{row.refunded > 0 && ` · ${money(row.refunded)} refunded`}</p></div>
        </li>)}</ul> : <p className="fv-muted">No sandbox payments.</p>}
      </div>}
    </>}
  </section>;
}
