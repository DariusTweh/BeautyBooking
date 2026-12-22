import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { getIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  if ((await getIdentity()).userId) redirect("/account");
  const { notice } = await searchParams;
  return (
    <div className="wrap auth-width page-space">
      <section className="panel stack">
        <h1>Sign in</h1>
        {notice === "confirmation" && <p className="feedback error">This confirmation link is invalid or expired.</p>}
        <AuthForm register={false} />
        <p className="muted">New here? <Link href="/sign-up">Create an account</Link></p>
      </section>
    </div>
  );
}
