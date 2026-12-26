import Link from "next/link";
import { randomUUID } from "node:crypto";
import { publicProfile, publicSalonLocation, publicServices } from "@/lib/directory";
import { Container } from "@/components/customer/sections";
import { ProfilePreview } from "@/components/profile-preview";
import { getIdentity } from "@/lib/session";
import { publicTrust } from "@/lib/trust";
import { PublicTrustPanel, TrustText } from "@/components/trust-panels";
import { TrustForm } from "@/components/trust-form";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const profile = await publicProfile((await params).slug);
  return { title: profile.name, robots: profile.is_demo ? { index: false } : undefined };
}

export default async function Profile({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const profile = await publicProfile(slug);
  const [services, trust, identity, salonAddress] = await Promise.all([publicServices(slug), publicTrust(slug), getIdentity(), publicSalonLocation(slug)]);

  return (
    <Container className="page-space stack">
      <Link className="back-link" href="/find">← Find by name</Link>
      <ProfilePreview profile={profile} services={services} salonAddress={salonAddress} />
      <PublicTrustPanel profile={trust} />
      <details className="panel stack"><summary>Report impersonation</summary>
        {identity.userId ? <TrustForm command="impersonation" target={slug} operation={randomUUID()} submit="Send impersonation report">
          <TrustText label="What makes this profile look like impersonation?" />
        </TrustForm> : <Link href="/sign-in">Sign in to report a profile</Link>}
      </details>
    </Container>
  );
}
