import Link from "next/link";

export default function NotFound() {
  return (
    <div className="wrap narrow page-space stack">
      <h1>Page unavailable</h1>
      <p>This link may have changed, or the profile may be private.</p>
      <Link href="/find" className="button">Find by name</Link>
    </div>
  );
}
