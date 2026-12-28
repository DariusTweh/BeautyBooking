"use client";

import type { ReactNode } from "react";
import type { ActionState } from "@/lib/action-state";
import { ActionForm, Submit } from "./forms";

export function GroupAmendmentForm({ action, label, children }: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  label: string;
  children: ReactNode;
}) {
  return <ActionForm action={action}>
    {(_, pending) => <>{children}<Submit pending={pending}>{label}</Submit></>}
  </ActionForm>;
}
