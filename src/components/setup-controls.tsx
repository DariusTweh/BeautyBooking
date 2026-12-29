"use client";

import { LegalConsent } from "@/components/legal-consent";
import { advanceSetup, publishSetup } from "@/app/pro/actions";
import { ActionForm, SelectField, Submit } from "./favored/forms-core";

export function SetupContinue({ step }: { step: number }) {
  return <ActionForm action={advanceSetup.bind(null, step)}>
    {(_, pending) => <Submit pending={pending}>Save and continue</Submit>}
  </ActionForm>;
}

export function SetupPublish({ visibility }: { visibility: string }) {
  return <ActionForm action={publishSetup}>
    {(state, pending) => <>
      <SelectField label="Who can book" name="visibility" state={state} defaultValue={visibility === "invite_only" ? "invite_only" : "public"}>
        <option value="public">Anyone with my link</option>
        <option value="invite_only">Clients I invite</option>
      </SelectField>
      <LegalConsent scope="stylist" />
      <Submit pending={pending}>Publish booking page</Submit>
    </>}
  </ActionForm>;
}
