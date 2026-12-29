"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { legalHref, legalVersions, type LegalScope } from "@/lib/legal";

export function LegalConsent({ scope }: { scope: LegalScope }) {
  const [state, setState] = useState<{ scope: LegalScope; documents: ReturnType<typeof legalVersions.parse> | null }>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/legal/requirements?scope=${scope}`, { signal: controller.signal, cache: "no-store" });
        setState({ scope, documents: response.ok ? legalVersions.parse(await response.json()) : null });
      } catch {
        if (!controller.signal.aborted) setState({ scope, documents: null });
      }
    }
    void load();
    return () => controller.abort();
  }, [scope]);

  if (!state || state.scope !== scope) return <p role="status" className="text-sm">Checking agreements…</p>;
  const { documents } = state;
  if (!documents) return <p role="status" className="text-sm">Agreements are temporarily unavailable. Refresh this page to retry.</p>;
  if (!documents.length) return null;

  return <fieldset key={documents.map(document => document.id).join(",")} className="space-y-2 rounded-md border border-line p-4 text-sm">
    <legend className="px-1 font-medium">Favored agreements</legend>
    <ul className="list-disc space-y-1 pl-5">
      {documents.map(document => <li key={document.id}>
        <input type="hidden" name="legal-version" value={document.id} />
        <Link className="underline underline-offset-4" href={legalHref(document)} target="_blank" rel="noopener">
          {document.title}, version {document.version} (opens in a new tab)
        </Link>
      </li>)}
    </ul>
    <label className="flex items-start gap-3">
      <input type="checkbox" name="legal-consent" required className="mt-0.5 size-4! shrink-0" />
      <span>I accept the Favored agreements listed above.</span>
    </label>
  </fieldset>;
}
