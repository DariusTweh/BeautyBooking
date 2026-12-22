import type { Metadata } from "next";
import Link from "next/link";
import { signOut } from "@/app/auth/actions";
import { requireIdentity } from "@/lib/session";

export const metadata: Metadata = { title: "Customer account" };

export default async function Account({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { email } = await requireIdentity();
  const { notice } = await searchParams;
  return (
    <div className="wrap narrow page-space stack">
      <div>
        <p className="eyebrow">Customer mode</p>
        <h1>Your account</h1>
        <p className="muted">{email}</p>
      </div>
      <section className="panel stack">
        <h2>Your next appointment</h2>
        <p>Online scheduling is coming later. You can already view service menus and public profiles.</p>
        <Link href="/find" className="button">Find by name</Link>
      </section>
      <div className="actions">
        <Link href="/pro" className="button secondary">Switch to professional mode</Link>
        <form action={signOut}><button className="button secondary">Sign out</button></form>
      </div>
      {notice === "sign-out" && <p className="feedback error">Sign-out failed. Please try again.</p>}
    </div>
  );
}
