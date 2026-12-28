"use client";

import { useActionState } from "react";
import { decideFinance, queueFinanceExecution } from "@/app/finance-actions";

export function FinanceReviewForm({ id, status }: { id: string; status: string }) {
  const [state, action, pending] = useActionState(decideFinance, { message: "" });
  const [queueState, queueAction, queuePending] = useActionState(queueFinanceExecution, { message: "" });
  if (status === "approved") return <form action={queueAction} className="fv-stack">
    <input type="hidden" name="review_id" value={id} />
    <button className="fv-action fv-action--secondary" disabled={queuePending}>{queuePending ? "Queueing…" : "Queue approved action"}</button>
    {queueState.message && <p role="status" className={queueState.ok ? "fv-feedback" : "fv-feedback fv-error"}>{queueState.message}</p>}
  </form>;
  return <form action={action} className="fv-stack">
    <input type="hidden" name="review_id" value={id} />
    <label className="fv-field">Decision <select name="decision" defaultValue="approve"><option value="approve">Approve for controlled worker processing</option><option value="reject">Reject</option></select></label>
    <label className="fv-field">Human decision reason <textarea name="note" rows={2} maxLength={2000} required /></label>
    <button className="fv-action fv-action--secondary" disabled={pending}>{pending ? "Saving…" : "Record finance decision"}</button>
    {state.message && <p role="status" className={state.ok ? "fv-feedback" : "fv-feedback fv-error"}>{state.message}</p>}
  </form>;
}
