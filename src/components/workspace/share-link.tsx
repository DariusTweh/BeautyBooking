"use client";

import { useState } from "react";

export function ShareLink({ path, label = "Copy booking link" }: { path: string; label?: string }) {
  const [status, setStatus] = useState("");
  return <>
    <button className="button secondary" type="button" onClick={async () => {
      try {
        await navigator.clipboard.writeText(new URL(path, location.origin).href);
        setStatus("Link copied.");
      } catch {
        setStatus(new URL(path, location.origin).href);
      }
    }}>{label}</button>
    <span className="small" style={{ overflowWrap: "anywhere" }} role="status">{status}</span>
  </>;
}
