"use client";

import { useActionState, type ReactNode } from "react";
import { writeTrust } from "@/app/trust-actions";

export function TrustForm({ command, target, operation, submit, children }: {
  command: string; target: string; operation: string; submit: string; children?: ReactNode;
}) {
  const [state, action, pending] = useActionState(writeTrust.bind(null, command, target, operation), { message: "" });
  return <form action={action} className="stack">
    {children}
    <button className="button secondary" disabled={pending}>{pending ? "Saving…" : submit}</button>
    {state.message && <p role="status" className={state.ok ? "feedback" : "feedback error"}>{state.message}</p>}
  </form>;
}
