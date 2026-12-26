import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHero } from "@/components/customer/sections";
import styles from "@/components/customer/customer.module.css";
import { AuthForm } from "@/components/auth-form";
import { getIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ notice?: string; intent?: string }> }) {
  const { notice, intent } = await searchParams;
  const stylist = intent === "stylist";
  if ((await getIdentity()).userId) redirect(stylist ? "/pro" : "/account");
  return (
    <div className={styles.authShell}>
      <section className="panel stack">
        <PageHero title={stylist ? "Sign in to your stylist workspace" : "Sign in"} description={stylist ? undefined : "View quotes, booking messages, and payment updates in one place."} />
        {notice === "confirmation" && <p className="feedback error">This confirmation link is invalid or expired.</p>}
        <AuthForm register={false} stylist={stylist} />
        {notice === "confirmation" && !stylist && <p><Link href="/sign-in?intent=stylist">Open your stylist workspace</Link></p>}
        <p className="muted">New here? <Link href={stylist ? "/sign-up?intent=stylist" : "/sign-up"}>Create an account</Link></p>
      </section>
    </div>
  );
}
