import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CustomerPage } from "@/components/aveeya/CustomerPage";
import { PageHero } from "@/components/aveeya/PageHero";
import { Container } from "@/components/aveeya/Section";
import { AuthForm } from "@/components/auth-form";
import { getIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUp({ searchParams }: { searchParams: Promise<{ intent?: string }> }) {
  const stylist = (await searchParams).intent === "stylist";
  if ((await getIdentity()).userId) redirect(stylist ? "/pro" : "/account");
  return (
    <CustomerPage>
      <PageHero crumbs={[{ label: "Home", href: "/" }, { label: "Create an account" }]} title={stylist ? "Create your stylist account" : "Create an account"} description={stylist ? "Manage your services and appointments." : "Save your appointments and stay in touch with your professional."} />
      <Container className="pb-[72px] md:pb-24 lg:pb-[120px]">
        <section className="mx-auto flex max-w-[560px] flex-col gap-5 rounded-md border border-line p-5 md:p-7">
        <p className="text-sm text-ink-2">Use one email for customer and professional mode.</p>
        <AuthForm register stylist={stylist} />
        <p className="text-sm text-ink-2">Already have an account? <Link className="underline" href={stylist ? "/sign-in?intent=stylist" : "/sign-in"}>Sign in</Link></p>
        </section>
      </Container>
    </CustomerPage>
  );
}
