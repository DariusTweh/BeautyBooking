"use client";

import { useActionState, type ReactNode } from "react";
import { writeTrust } from "@/app/trust-actions";

export function TrustForm({ command, target, operation, submit, children, favored = false }: {
  command: string; target: string; operation: string; submit: string; children?: ReactNode; favored?: boolean;
}) {
  const [state, action, pending] = useActionState(writeTrust.bind(null, command, target, operation), { message: "" });
  return <form action={action} className={favored ? "fv-stack" : "stack"}>
    {children}
    <button className={favored ? "fv-action fv-action--secondary" : "button secondary"} disabled={pending}>{pending ? "Saving…" : submit}</button>
    {state.message && <p role="status" className={favored
      ? `fv-feedback${state.ok ? "" : " fv-error"}` : state.ok ? "feedback" : "feedback error"}>{state.message}</p>}
  </form>;
}
