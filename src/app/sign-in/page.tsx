import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { PageHero } from "@/components/aveeya/PageHero";
import { Container } from "@/components/aveeya/Section";
import { AuthForm } from "@/components/auth-form";
import { getIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ notice?: string; intent?: string }> }) {
  const { notice, intent } = await searchParams;
  const stylist = intent === "stylist";
  if ((await getIdentity()).userId) redirect(stylist ? "/pro" : "/account");
  return (
    <CustomerPage>
      <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Sign in" }]} title={stylist ? "Sign in to your stylist workspace" : "Sign in"} description={stylist ? "Manage your services and appointments." : "View quotes, booking messages, and payment updates in one place."} />
      <Container className="pb-[72px] md:pb-24 lg:pb-[120px]">
        <section className="mx-auto flex max-w-[560px] flex-col gap-5 rounded-md border border-line p-5 md:p-7">
        {notice === "confirmation" && <p className="feedback error">This confirmation link is invalid or expired.</p>}
        <AuthForm register={false} stylist={stylist} />
        {notice === "confirmation" && !stylist && <p><Link href="/sign-in?intent=stylist">Open your stylist workspace</Link></p>}
        <p className="text-sm text-ink-2">New here? <Link className="underline" href={stylist ? "/sign-up?intent=stylist" : "/sign-up"}>Create an account</Link></p>
        </section>
      </Container>
    </CustomerPage>
  );
}
