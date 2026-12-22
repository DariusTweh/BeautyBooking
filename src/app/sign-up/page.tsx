import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { getIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUp() {
  if ((await getIdentity()).userId) redirect("/account");
  return (
    <div className="wrap auth-width page-space">
      <section className="panel stack">
        <h1>Create an account</h1>
        <p className="muted">Use one email for customer and professional mode.</p>
        <AuthForm register />
        <p className="muted">Already have an account? <Link href="/sign-in">Sign in</Link></p>
      </section>
    </div>
  );
}
