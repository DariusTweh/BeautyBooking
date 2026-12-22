"use client";

export default function ErrorView({ reset }: { reset: () => void }) {
  return (
    <div className="wrap narrow page-space stack">
      <h1>Something went wrong</h1>
      <p>We couldn’t load this page. Try again in a moment.</p>
      <button type="button" className="button" onClick={reset}>Try again</button>
    </div>
  );
}
