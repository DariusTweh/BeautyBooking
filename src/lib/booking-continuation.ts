import { cookies } from "next/headers";
import { safeBookingPath } from "./booking-validation";

const name = "booking-return";

export async function setBookingContinuation(path: string) {
  const safe = safeBookingPath(path);
  if (!safe) return;
  const store = await cookies();
  store.set(name, safe, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: 30 * 60,
    secure: process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("https://") === true,
  });
}

export async function consumeBookingContinuation() {
  const store = await cookies();
  const value = store.get(name)?.value;
  if (!value) return null;
  store.delete(name);
  return safeBookingPath(value);
}
