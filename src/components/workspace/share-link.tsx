"use client";

import { useState } from "react";

export function ShareLink({ path }: { path: string }) {
  const [status, setStatus] = useState("");
  return <>
    <button className="button secondary" type="button" onClick={async () => {
      try {
        await navigator.clipboard.writeText(new URL(path, location.origin).href);
        setStatus("Booking link copied.");
      } catch {
        setStatus("Open the booking page and copy its URL from the address bar.");
      }
    }}>Copy booking link</button>
    <span className="small" role="status">{status}</span>
  </>;
}
