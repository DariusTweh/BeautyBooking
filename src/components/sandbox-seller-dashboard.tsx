"use client";

import { useEffect, useRef, useState } from "react";
import { loadConnectAndInitialize } from "@stripe/connect-js/pure";
import type { StripeConnectInstance } from "@stripe/connect-js";

async function fetchClientSecret() {
  const response = await fetch("/api/stripe-sandbox/account-session", { method: "POST" });
  if (!response.ok) throw new Error("Stripe account session unavailable.");
  const { client_secret: secret }: { client_secret?: string } = await response.json();
  if (!secret) throw new Error("Stripe account session unavailable.");
  return secret;
}

export function SandboxSellerDashboard({ publishableKey }: { publishableKey: string }) {
  const instance = useRef<StripeConnectInstance | null>(null);
  const payouts = useRef<HTMLDivElement>(null);
  const settings = useRef<HTMLDivElement>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [payoutsUnavailable, setPayoutsUnavailable] = useState(false);
  const [settingsUnavailable, setSettingsUnavailable] = useState(false);

  useEffect(() => {
    const container = payouts.current;
    if (!container) return;
    const connect = loadConnectAndInitialize({ publishableKey, fetchClientSecret });
    instance.current = connect;
    const list = connect.create("payouts-list");
    list.setOnLoadError(() => setPayoutsUnavailable(true));
    container.appendChild(list);
    return () => {
      instance.current = null;
      list.remove();
    };
  }, [publishableKey]);

  useEffect(() => {
    const container = settings.current;
    if (!showSettings || !container || !instance.current) return;
    const account = instance.current.create("account-management");
    account.setOnLoadError(() => setSettingsUnavailable(true));
    container.appendChild(account);
    return () => account.remove();
  }, [showSettings, publishableKey]);

  return <section className="panel stack" aria-labelledby="stripe-payouts">
    <h2 id="stripe-payouts">Stripe payout details</h2>
    <div ref={payouts} />
    {payoutsUnavailable && <p role="status">Stripe payout details are temporarily unavailable. Your payout history is below.</p>}
    <details onToggle={event => setShowSettings(event.currentTarget.open)}>
      <summary>Manage Stripe account</summary>
      <div ref={settings} />
      {settingsUnavailable && <p role="status">Stripe account settings are temporarily unavailable.</p>}
    </details>
  </section>;
}
