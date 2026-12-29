"use client";

import type { ReactNode } from "react";
import type { ActionState } from "@/lib/action-state";
import { attestAdult, requestAccountDeletion } from "@/app/operational-actions";
import { ActionForm, Submit } from "./favored/forms-core";

export function OperationalForm({ action, label, children }: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  label: string;
  children?: ReactNode;
}) {
  return <ActionForm action={action} className="fv-stack">
    {(_, pending) => <>{children}<Submit pending={pending}>{label}</Submit></>}
  </ActionForm>;
}

export function AccountDeletionForm() {
  return <OperationalForm action={requestAccountDeletion} label="Request account deletion">
    <label className="fv-check"><input type="checkbox" name="confirm" required />I want Favored to review my account deletion request.</label>
  </OperationalForm>;
}

export function AdultAttestationForm() {
  return <OperationalForm action={attestAdult} label="Confirm age eligibility">
    <label className="fv-check"><input type="checkbox" name="adult" required />I am at least 18 years old.</label>
  </OperationalForm>;
}
