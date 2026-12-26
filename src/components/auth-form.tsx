"use client";

import { signIn, signUp } from "@/app/auth/actions";
import { ActionForm, Field } from "./forms";
import { Button } from "./aveeya/Button";

export function AuthForm({ register, stylist = false }: { register: boolean; stylist?: boolean }) {
  return (
    <ActionForm action={register ? signUp : signIn} resetOnSuccess>
      {(state, pending) => (
        <>
          {stylist && <input type="hidden" name="intent" value="stylist" />}
          <Field name="email" label="Email" type="email" required autoComplete="email" maxLength={254} state={state} />
          <Field name="password" label="Password" type="password" required autoComplete={register ? "new-password" : "current-password"}
            minLength={register ? 12 : undefined} maxLength={128} hint={register ? "Use at least 12 characters." : undefined} state={state} />
          <Button submit fullWidth disabled={pending}>{pending ? "Please wait…" : register ? "Create account" : "Sign in"}</Button>
        </>
      )}
    </ActionForm>
  );
}
