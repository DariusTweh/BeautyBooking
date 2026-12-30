"use client";

import { useState } from "react";

export function InvoiceTimestamp({ label }: { label: string }) {
  const [timestamp, setTimestamp] = useState("");
  return <label className="fv-field">{label} (optional, defaults to now)
    <input type="datetime-local" onChange={event => {
      const time = new Date(event.currentTarget.value);
      setTimestamp(Number.isNaN(time.getTime()) ? "" : time.toISOString());
    }} />
    <input type="hidden" name="occurred-at" value={timestamp} />
  </label>;
}
