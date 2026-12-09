"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { apiPost } from "../../lib/api";

function back(msg: string, ok: boolean): never {
  revalidatePath("/orders");
  redirect(`/orders?${new URLSearchParams({ [ok ? "ok" : "err"]: msg })}`);
}

const HELP: Record<string, string> = {
  MAIL_NOT_CONFIGURED:
    "Emails are off: add BREVO_API_KEY to /etc/chambelli/env on the server and restart (see the help link at the top).",
  CJ_NOT_CONFIGURED: "CJ isn't set up on the server (CJ_API_KEY and CJ_API_BASE_URL).",
  ORDER_NOT_SHIPPABLE: "This order isn't paid, or it was cancelled.",
  ORDER_NOT_FOUND: "Order not found.",
  VALIDATION_FAILED: "Please check what you typed.",
};

const EMAIL: Record<string, string> = {
  sent: "email sent to the customer",
  already_sent: "email was already sent before",
  not_configured: "no email: emails are off (BREVO_API_KEY not set)",
  no_email: "no email: the order has no customer email",
  failed: "email FAILED to send (see the API log)",
  skipped: "no email (already delivered)",
};

const str = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

export async function saveCjOrder(form: FormData) {
  const r = await apiPost(`/v1/admin/orders/${str(form, "id")}/cj`, {
    cjOrderId: str(form, "cjOrderId"),
  });
  if (r.error) back(HELP[r.error] ?? r.error, false);
  back("CJ order saved. Tracking is picked up by the next check (or press “Check CJ now”).", true);
}

export async function markShipped(form: FormData) {
  const r = await apiPost<{ email: string }>(`/v1/admin/orders/${str(form, "id")}/shipped`, {
    trackingNumber: str(form, "trackingNumber"),
    ...(str(form, "carrier") ? { carrier: str(form, "carrier") } : {}),
  });
  if (r.error) back(HELP[r.error] ?? r.error, false);
  back(`Marked shipped: ${EMAIL[r.data!.email] ?? r.data!.email}.`, r.data!.email !== "failed");
}

export async function markDelivered(form: FormData) {
  const r = await apiPost<{ email: string }>(`/v1/admin/orders/${str(form, "id")}/delivered`);
  if (r.error) back(HELP[r.error] ?? r.error, false);
  back(`Marked delivered: ${EMAIL[r.data!.email] ?? r.data!.email}.`, r.data!.email !== "failed");
}

export async function resend(form: FormData) {
  const r = await apiPost<{ status: string; error?: string }>(
    `/v1/admin/orders/${str(form, "id")}/email`,
    { kind: str(form, "kind") },
  );
  if (r.error) back(HELP[r.error] ?? r.error, false);
  back(
    r.data!.status === "sent"
      ? "Email sent again."
      : `Not sent: ${EMAIL[r.data!.status] ?? r.data!.status}${r.data!.error ? ` (${r.data!.error})` : ""}`,
    r.data!.status === "sent",
  );
}

export async function checkNow() {
  const r = await apiPost<{
    checked: number;
    foundInCj: number;
    shipped: number;
    delivered: number;
    emailsSent: number;
    confirmations: number;
    cancelledInCj: string[];
    errors: number;
  }>("/v1/admin/orders/check");
  if (r.error) back(HELP[r.error] ?? r.error, false);
  const s = r.data!;
  back(
    `Checked ${s.checked} open orders: ${s.foundInCj} found in CJ, ${s.shipped} shipped, ${s.delivered} delivered, ${s.emailsSent + s.confirmations} emails sent${s.errors ? `, ${s.errors} errors` : ""}.${s.cancelledInCj.length ? ` CJ cancelled: ${s.cancelledInCj.join(", ")} (refund these).` : ""}`,
    !s.errors,
  );
}

export async function testEmail(form: FormData) {
  const r = await apiPost<{ results: Array<{ kind: string; ok: boolean; error?: string }> }>(
    "/v1/admin/orders/test-email",
    { to: str(form, "to") },
  );
  if (r.error) back(HELP[r.error] ?? r.error, false);
  const failed = r.data!.results.filter((x) => !x.ok);
  if (failed.length)
    back(
      `Some test emails failed: ${failed.map((f) => `${f.kind} (${f.error})`).join(", ")}`,
      false,
    );
  back(`3 test emails sent to ${str(form, "to")}. Check the inbox (and spam folder).`, true);
}

/** After uploading the Zambeel order file: marks the listed orders as sent (docs/SA-AE.md). */
export async function zambeelSent(form: FormData) {
  const market = str(form, "market");
  const orderIds = form.getAll("orderId").map(String).filter(Boolean);
  if (!orderIds.length) back("No orders to mark.", false);
  const r = await apiPost<{ updated: number }>(`/v1/admin/zambeel/${market}/sent`, { orderIds });
  if (r.error) back(HELP[r.error] ?? r.error, false);
  back(
    `${r.data!.updated} orders marked as sent to Zambeel. When Zambeel ships one, use “Shipped” below to email the customer.`,
    true,
  );
}
