"use client";

import { PageHeading } from "@/components/favored/ui";

export default function WorkspaceError({ retry }: { retry: () => void }) {
  return <div className="fv-workflow">
    <PageHeading title="This page is temporarily unavailable" />
    <section className="fv-card fv-stack">
      <p role="alert">We couldn’t load this page. Try again in a moment.</p>
      <button type="button" className="fv-action" onClick={retry}>Try again</button>
    </section>
  </div>;
}
