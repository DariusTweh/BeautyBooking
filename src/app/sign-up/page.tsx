import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { getIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUp({ searchParams }: { searchParams: Promise<{ intent?: string }> }) {
  const stylist = (await searchParams).intent === "stylist";
  if ((await getIdentity()).userId) redirect(stylist ? "/pro" : "/account");
  return (
    <div className="wrap auth-width page-space">
      <section className="panel stack">
        <h1>{stylist ? "Create your stylist account" : "Create an account"}</h1>
        <p className="muted">Use one email for customer and professional mode.</p>
        <AuthForm register stylist={stylist} />
        <p className="muted">Already have an account? <Link href={stylist ? "/sign-in?intent=stylist" : "/sign-in"}>Sign in</Link></p>
      </section>
    </div>
  );
}
