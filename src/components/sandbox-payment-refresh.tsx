"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function SandboxPaymentRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [router]);

  return <p role="status">Verifying your payment with Stripe…</p>;
}
