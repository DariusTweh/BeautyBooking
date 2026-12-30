"use server";

import { legalConsentMessage, readLegal } from "@/lib/legal-server";
import { legalConsent } from "@/lib/legal";
import { redirect } from "next/navigation";
import { invalid, type ActionState } from "@/lib/action-state";
import { consumeBookingContinuation, setBookingContinuation } from "@/lib/booking-continuation";
import { bookingInstant } from "@/lib/booking-validation";
import { sessionClient } from "@/lib/supabase";
import { credentials, registration, rowId } from "@/lib/validation";

export async function signIn(_: ActionState, form: FormData): Promise<ActionState> {
  const input = credentials.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const client = await sessionClient();
  const { error } = await client.auth.signInWithPassword(input.data);
  if (error) return { message: error.code === "email_not_confirmed"
    ? "Confirm your email before signing in."
    : "Sign-in failed. Check your email and password, then try again." };
  const stylist = form.get("intent") === "stylist";
  const booking = !stylist ? rowId.safeParse(form.get("booking")).data : undefined;
  const continuation = await consumeBookingContinuation();
  redirect(booking ? `/bookings/${booking}` : continuation ?? (stylist ? "/pro/setup" : "/account"));
}

export async function signUp(_: ActionState, form: FormData): Promise<ActionState> {
  const input = registration.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const client = await sessionClient();
  const stylist = form.get("intent") === "stylist";
  const sandboxStylist = process.env.FAVORED_HOSTED_SANDBOX_STYLIST_EMAIL?.trim().toLowerCase();
  if (stylist && sandboxStylist && input.data.email.toLowerCase() !== sandboxStylist) {
    return { message: "Professional registration is limited to authorized sandbox testers." };
  }
  if (form.get("adult-consent") !== "on") return { message: "Confirm you are at least 18 years old to create an account." };
  const versions = legalConsent(form);
  const agreements = await readLegal("registration");
  if (!versions || !agreements || agreements.length !== versions.length ||
      agreements.some(agreement => !versions.includes(agreement.id))) return { message: legalConsentMessage };
  const { data, error } = await client.auth.signUp({
    ...input.data,
    // This metadata is a navigation preference for email confirmation on another device.
    // Access to professional records still comes from the session and business ownership.
    options: { data: { ...(stylist && { signup_intent: "stylist" }), legal_versions: versions, favored_adult: true } },
  });
  if (error) return { message: "Couldn't create an account. Try again in a moment." };
  if (data.session) redirect((await consumeBookingContinuation()) ?? (stylist ? "/pro/setup" : "/account"));
  return { ok: true, message: "Check your email for a confirmation link. If you already have an account, sign in." };
}

export async function signOut() {
  const client = await sessionClient();
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) redirect("/account?notice=sign-out");
  await consumeBookingContinuation();
  redirect("/");
}

export async function continueAfterSignIn(path: string, form?: FormData) {
  const time = bookingInstant.safeParse(form?.get("time"));
  const selection = time.success && path.startsWith("/book/") && path.includes("?")
    ? `${path}&time=${encodeURIComponent(time.data)}` : path;
  await setBookingContinuation(selection);
  redirect("/sign-in");
}
