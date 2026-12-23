"use client";

import { useActionState } from "react";
import { decideFinance } from "@/app/finance-actions";

export function FinanceReviewForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState(decideFinance, { message: "" });
  return <form action={action} className="stack">
    <input type="hidden" name="review_id" value={id} />
    <label className="field">Decision <select name="decision" defaultValue="approve"><option value="approve">Approve for controlled worker processing</option><option value="reject">Reject</option></select></label>
    <label className="field">Human decision reason <textarea name="note" rows={2} maxLength={2000} required /></label>
    <button className="button secondary" disabled={pending}>{pending ? "Saving…" : "Record finance decision"}</button>
    {state.message && <p role="status" className={state.ok ? "feedback" : "feedback error"}>{state.message}</p>}
  </form>;
}
