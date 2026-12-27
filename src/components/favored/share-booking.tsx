"use client";

import { Link2 } from "lucide-react";
import { useState } from "react";

export function ShareBooking({ path }: { path: string }) {
  const [result, setResult] = useState("");
  const [fallback, setFallback] = useState("");

  async function copyLink() {
    const url = new URL(path, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setFallback("");
      setResult("Booking link copied.");
    } catch {
      setFallback(url);
      setResult("Select and copy your booking link.");
    }
  }

  return <div className="fv-share">
    <button type="button" className="fv-action fv-action--secondary" onClick={copyLink}>
      <Link2 size={17} aria-hidden /> Share booking link
    </button>
    {!!result && <p role="status" className="fv-share-result">{result}</p>}
    {!!fallback && <input className="fv-share-input" aria-label="Booking link" readOnly value={fallback}
      onFocus={event => event.currentTarget.select()} />}
  </div>;
}
