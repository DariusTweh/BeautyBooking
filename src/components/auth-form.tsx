"use client";

import { LegalConsent } from "@/components/legal-consent";
import { signIn, signUp } from "@/app/auth/actions";
import { ActionForm, Field, Submit } from "./forms";

export function AuthForm({ register, stylist = false, booking }: { register: boolean; stylist?: boolean; booking?: string }) {
  return (
    <ActionForm action={register ? signUp : signIn} resetOnSuccess className="fv-stack">
      {(state, pending) => (
        <>
          {stylist && <input type="hidden" name="intent" value="stylist" />}
          {!register && booking && <input type="hidden" name="booking" value={booking} />}
          <Field name="email" label="Email" type="email" required autoComplete="email" maxLength={254} state={state} />
          <Field name="password" label="Password" type="password" required autoComplete={register ? "new-password" : "current-password"}
            minLength={register ? 12 : undefined} maxLength={128} hint={register ? "Use at least 12 characters." : undefined} state={state} />
          {register && <>
            <label className="fv-check"><input type="checkbox" name="adult-consent" required />I am at least 18 years old.</label>
            <LegalConsent scope="registration" />
          </>}
          <Submit className="fv-action" pending={pending}>{register ? "Create account" : "Sign in"}</Submit>
        </>
      )}
    </ActionForm>
  );
}
