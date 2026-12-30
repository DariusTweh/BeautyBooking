import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeading } from "@/components/favored/ui";
import { AuthForm } from "@/components/auth-form";
import { getIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUp({ searchParams }: { searchParams: Promise<{ intent?: string }> }) {
  const stylist = (await searchParams).intent === "stylist";
  if ((await getIdentity()).userId) redirect(stylist ? "/pro" : "/account");
  return <>
    <PageHeading title={stylist ? "Create your stylist account" : "Create an account"} />
    <p className="fv-muted">{stylist && process.env.FAVORED_HOSTED_SANDBOX_STYLIST_EMAIL
      ? "Hosted sandbox for authorized testers. Use test business details. Your workspace will stay private."
      : "Use one email for customer and professional mode."}</p>
    <AuthForm register stylist={stylist} />
    <p className="fv-muted">Already have an account? <Link href={stylist ? "/sign-in?intent=stylist" : "/sign-in"}>Sign in</Link></p>
  </>;
}
