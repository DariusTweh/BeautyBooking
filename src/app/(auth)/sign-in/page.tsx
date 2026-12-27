import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeading } from "@/components/favored/ui";
import { AuthForm } from "@/components/auth-form";
import { rowId } from "@/lib/validation";
import { getIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ notice?: string; intent?: string; booking?: string }> }) {
  const { notice, intent, booking } = await searchParams;
  const stylist = intent === "stylist";
  const appointment = !stylist ? rowId.safeParse(booking).data : undefined;
  if ((await getIdentity()).userId) redirect(appointment ? `/bookings/${appointment}` : stylist ? "/pro" : "/account");
  return <>
    <PageHeading title={stylist ? "Sign in to your stylist workspace" : "Sign in"} />
    {notice === "confirmation" && <p className="fv-feedback fv-error">This confirmation link is invalid or expired.</p>}
    <AuthForm register={false} stylist={stylist} booking={appointment} />
    {notice === "confirmation" && !stylist && <p><Link href="/sign-in?intent=stylist">Open your stylist workspace</Link></p>}
    <p className="fv-muted">New here? <Link href={stylist ? "/sign-up?intent=stylist" : "/sign-up"}>Create an account</Link></p>
    <nav className="fv-actions" aria-label="Account access">
      <Link href="/sign-in" aria-current={!stylist ? "page" : undefined}>Customer sign in</Link>
      <Link href="/sign-in?intent=stylist" aria-current={stylist ? "page" : undefined}>Stylist sign in</Link>
    </nav>
  </>;
}
