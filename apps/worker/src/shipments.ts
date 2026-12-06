import { checkShipments, sendMissedConfirmations } from "@chambelli/notifications";
import { cjClient, cjReady } from "./cj.js";

/**
 * Customer order emails (docs/ORDER-EMAILS.md): asks CJ about every open website order and sends
 * the "shipped" (with tracking) and "delivered" emails, then sends any confirmation that didn't go
 * out at payment time. Runs every 12 hours.
 */
export async function runOrderEmails() {
  try {
    const confirmations = await sendMissedConfirmations();
    if (confirmations) console.log(`Order emails: ${confirmations} missed confirmations sent`);
    if (!cjReady()) return;
    const s = await checkShipments(cjClient());
    console.log(
      `Order tracking: ${s.checked} open orders, ${s.foundInCj} found in CJ, ${s.shipped} shipped, ${s.delivered} delivered, ${s.emailsSent} emails sent, ${s.errors} errors`,
    );
    if (s.cancelledInCj.length)
      console.warn(
        `CJ cancelled these orders (refund them in the hub): ${s.cancelledInCj.join(", ")}`,
      );
  } catch (e) {
    console.error("Order tracking check failed", e);
  }
}
