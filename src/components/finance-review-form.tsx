"use client";

import { useActionState } from "react";
import { decideFinance, queueFinanceExecution } from "@/app/finance-actions";

export function FinanceReviewForm({ id, status }: { id: string; status: string }) {
  const [state, action, pending] = useActionState(decideFinance, { message: "" });
  const [queueState, queueAction, queuePending] = useActionState(queueFinanceExecution, { message: "" });
  if (status === "approved") return <form action={queueAction} className="stack">
    <input type="hidden" name="review_id" value={id} />
    <button className="button secondary" disabled={queuePending}>{queuePending ? "Queueing…" : "Queue approved action"}</button>
    {queueState.message && <p role="status" className={queueState.ok ? "feedback" : "feedback error"}>{queueState.message}</p>}
  </form>;
  return <form action={action} className="stack">
    <input type="hidden" name="review_id" value={id} />
    <label className="field">Decision <select name="decision" defaultValue="approve"><option value="approve">Approve for controlled worker processing</option><option value="reject">Reject</option></select></label>
    <label className="field">Human decision reason <textarea name="note" rows={2} maxLength={2000} required /></label>
    <button className="button secondary" disabled={pending}>{pending ? "Saving…" : "Record finance decision"}</button>
    {state.message && <p role="status" className={state.ok ? "feedback" : "feedback error"}>{state.message}</p>}
  </form>;
}
