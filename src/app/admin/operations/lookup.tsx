"use client";

import Link from "next/link";
import { useActionState } from "react";
import { SectionHeading } from "@/components/favored/ui";
import { Field, Submit } from "@/components/favored/forms-core";
import type { Json } from "@/lib/database.types";
import { money } from "@/lib/format";
import { findOperation } from "./actions";

export function OperationalDetails({ record, currency = false }: { record?: Json; currency?: boolean }) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const records = Object.entries(record);
  const cases = Array.isArray(record.cases) ? record.cases : [];
  return <>
    <dl className="fv-metrics">{records.map(([key, value]) => {
      if ((currency && key === "scope") || (typeof value !== "number" && typeof value !== "string")) return null;
      const formatted = typeof value === "number" && (currency || key.includes("cents")) ? money(value) : String(value);
      return <div key={key}><dt className="capitalize">{key.replaceAll("_", " ")}</dt><dd className="wrap-anywhere">{formatted}</dd></div>;
    })}</dl>
    {!!cases.length && <ul className="fv-records">{cases.map(id => typeof id === "string" &&
      <li key={id}><Link href={`/admin/cases/${id}`}>Open case {id}</Link></li>)}</ul>}
  </>;
}

export function OperationalLookup({ scope, title }: { scope: "individual" | "group" | "dispute"; title: string }) {
  const [state, action, pending] = useActionState(findOperation.bind(null, scope), {});
  const results = Array.isArray(state.result) ? state.result : state.result ? [state.result] : [];
  return <section className="fv-card fv-stack">
    <SectionHeading title={title} />
    <form action={action} className="fv-stack">
      <Field name="reference" label={scope === "dispute" ? "Stripe dispute or charge reference" : "Appointment reference"} maxLength={160} required />
      <div><Submit pending={pending}>Search</Submit></div>
    </form>
    {state.message && <p role="status">{state.message}</p>}
    {results.map((record, index) => <div className="fv-card" key={index}>
      <OperationalDetails record={record} />
      {scope === "dispute" && record && typeof record === "object" && !Array.isArray(record) && typeof record.id === "string" &&
        /^dp_[A-Za-z0-9]{3,150}$/.test(record.id) && <Link href={`/admin/operations/evidence/${record.id}`}>Download evidence for review</Link>}
    </div>)}
  </section>;
}
