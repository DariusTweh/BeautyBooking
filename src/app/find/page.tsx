import type { Metadata } from "next";
import Link from "next/link";
import { NameSearch } from "@/components/name-search";
import { findByName } from "@/lib/directory";
import { lookup } from "@/lib/validation";

export const metadata: Metadata = { title: "Find by name" };

export default async function Find({ searchParams }: { searchParams: Promise<{ name?: string | string[] }> }) {
  const { name } = await searchParams;
  const parsed = lookup.safeParse(name);
  const results = parsed.success ? await findByName(parsed.data) : [];
  return (
    <div className="wrap narrow page-space stack">
      <div>
        <h1>Find by name</h1>
        <p className="muted">Enter the full name of a professional or business with a public profile.</p>
      </div>
      <div className="panel"><NameSearch id="find-name" value={typeof name === "string" ? name.slice(0, 100) : ""} /></div>
      {name !== undefined && !parsed.success && <p className="feedback error">Enter one full name, up to 100 characters.</p>}
      {parsed.success && (
        <section aria-labelledby="results-title" className="stack">
          <h2 id="results-title">{results.length ? "Matching profiles" : "No matching profiles"}</h2>
          {results.length ? (
            <ul className="unlisted stack">
              {results.map((profile) => (
                <li key={profile.slug} className="panel result">
                  <div>
                    {profile.is_demo && <p className="eyebrow">Fictional demo</p>}
                    <h3><Link href={`/p/${profile.slug}`}>{profile.name}</Link></h3>
                    <p className="muted">{profile.professional_name} · {profile.city}, {profile.region}</p>
                  </div>
                  <Link className="button secondary" href={`/p/${profile.slug}`} aria-label={`View profile for ${profile.name} in ${profile.city}`}>View profile <span aria-hidden="true">↗</span></Link>
                </li>
              ))}
            </ul>
          ) : <p>Check the spelling or ask your professional for their profile link.</p>}
        </section>
      )}
    </div>
  );
}
