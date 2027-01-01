import { after } from "next/server";
import { dispatchNotifications } from "./notification-dispatch";
import { reportOperationalError } from "./observability";
import { sandboxConfig, stripeClient } from "./stripe-sandbox/config";
import { sandboxDb } from "./stripe-sandbox/store";
import { runSandboxTick } from "./stripe-sandbox/worker";

export function wakeBookingWorkers(reconcilePayments = false) {
  // The database outbox and inbox retain work across failed or interrupted wakeups.
  after(async () => {
    if (reconcilePayments) {
      try {
        const config = sandboxConfig();
        if (config) await sandboxDb(config, db => runSandboxTick(db, stripeClient(config), config, true));
      } catch (error) {
        await reportOperationalError("booking_payment_wakeup_failed", error);
      }
    }
    try {
      await dispatchNotifications();
    } catch (error) {
      await reportOperationalError("booking_notification_wakeup_failed", error);
    }
  });
}
