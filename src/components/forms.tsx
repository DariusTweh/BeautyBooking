"use client";

import { startTransition, useActionState, useEffect, useId, useRef, type ComponentProps, type ReactNode } from "react";
import type { ActionState } from "@/lib/action-state";

type Action = (state: ActionState, form: FormData) => Promise<ActionState>;

export function ActionForm({ action, children, resetOnSuccess = false, className, id }: {
  action: Action;
  children: (state: ActionState, pending: boolean) => ReactNode;
  resetOnSuccess?: boolean;
  className?: string;
  id?: string;
}) {
  const [state, dispatch, pending] = useActionState(action, { message: "" });
  const form = useRef<HTMLFormElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!state.message) return;
    if (!state.ok) feedback.current?.focus();
    if (state.ok && resetOnSuccess) form.current?.reset();
  }, [state, resetOnSuccess]);

  return (
    <form id={id} ref={form} action={dispatch} className={className || "stack"} onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      startTransition(() => dispatch(data));
    }}>
      {children(state, pending)}
      {state.message && <p ref={feedback} tabIndex={-1} className={state.ok ? "feedback success" : "feedback error"} role="status">{state.message}</p>}
    </form>
  );
}

type FieldProps = {
  label: string;
  name: string;
  state?: ActionState;
  hint?: string;
};

export function Field({ label, state, hint, name, ...input }: FieldProps & ComponentProps<"input">) {
  const id = useId();
  const error = state?.fields?.[name]?.[0];
  const description = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <small className="muted" id={`${id}-hint`}>{hint}</small>}
      <input {...input} name={name} id={id} aria-invalid={!!error} aria-describedby={description || undefined} />
      {error && <small className="field-error" id={`${id}-error`}>{error}</small>}
    </div>
  );
}

export function SelectField({ label, state, name, children, ...select }: FieldProps & ComponentProps<"select">) {
  const id = useId();
  const error = state?.fields?.[name]?.[0];
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select {...select} name={name} id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}>{children}</select>
      {error && <small className="field-error" id={`${id}-error`}>{error}</small>}
    </div>
  );
}

export function TextAreaField({ label, state, hint, name, ...textarea }: FieldProps & ComponentProps<"textarea">) {
  const id = useId();
  const error = state?.fields?.[name]?.[0];
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <small id={`${id}-hint`} className="muted">{hint}</small>}
      <textarea {...textarea} name={name} id={id} aria-invalid={!!error}
        aria-describedby={[hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined} />
      {error && <small className="field-error" id={`${id}-error`}>{error}</small>}
    </div>
  );
}

export function Submit({ pending, children, className = "button" }: { pending: boolean; children: ReactNode; className?: string }) {
  return <button className={className} disabled={pending}>{pending ? "Working…" : children}</button>;
}
