import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHero } from "@/components/customer/sections";
import styles from "@/components/customer/customer.module.css";
import { AuthForm } from "@/components/auth-form";
import { getIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUp({ searchParams }: { searchParams: Promise<{ intent?: string }> }) {
  const stylist = (await searchParams).intent === "stylist";
  if ((await getIdentity()).userId) redirect(stylist ? "/pro" : "/account");
  return (
    <div className={styles.authShell}>
      <section className="panel stack">
        <PageHero title={stylist ? "Create your stylist account" : "Create an account"} description={stylist ? undefined : "Save your appointments and stay in touch with your professional."} />
        <p className="muted">Use one email for customer and professional mode.</p>
        <AuthForm register stylist={stylist} />
        <p className="muted">Already have an account? <Link href={stylist ? "/sign-in?intent=stylist" : "/sign-in"}>Sign in</Link></p>
      </section>
    </div>
  );
}
