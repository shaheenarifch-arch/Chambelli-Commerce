/**
 * Customer order emails (Dec 2026): one when the order is paid, one when it ships (with
 * tracking) and one when it is delivered. Each email goes out at most once per order; the
 * Order row records when (confirmationEmailAt, shippedEmailAt, deliveredEmailAt).
 * Help: docs/ORDER-EMAILS.md
 */
import { db, FulfillmentProvider, OrderStatus, SupplierType } from "@chambelli/database";
import type { CJConnector } from "@chambelli/cj";
import { mailConfig, mailConfigured, sendEmail, type MailConfig } from "./mailer.js";
import { renderEmail, type EmailKind, type OrderEmailData } from "./templates.js";

export { mailConfig, mailConfigured, sendEmail } from "./mailer.js";
export type { MailConfig, Email } from "./mailer.js";
export { renderEmail, trackingLink, escapeHtml, money } from "./templates.js";
export type { EmailKind, OrderEmailData, RenderedEmail } from "./templates.js";

const FIELD = {
  confirmation: "confirmationEmailAt",
  shipped: "shippedEmailAt",
  delivered: "deliveredEmailAt",
} as const;

export type NotifyResult =
  | { status: "sent"; kind: EmailKind; to: string }
  | { status: "already_sent" | "not_configured" | "no_email" | "not_found"; kind: EmailKind }
  | { status: "failed"; kind: EmailKind; error: string };

const orderInclude = {
  customer: true,
  shippingAddress: true,
  items: true,
  fulfillments: { orderBy: { updatedAt: "desc" as const } },
} as const;

function bareDomain(domain: string): string {
  return domain.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
}

/** The latest tracking number recorded for the order, if any. */
function tracking(
  fulfillments: Array<{
    trackingNumber: string | null;
    carrier: string | null;
    trackingUrl: string | null;
  }>,
) {
  const f = fulfillments.find((x) => x.trackingNumber);
  return {
    trackingNumber: f?.trackingNumber ?? null,
    carrier: f?.carrier ?? null,
    trackingUrl: f?.trackingUrl ?? null,
  };
}

/**
 * Sends one customer email for an order. Never throws, so a payment or shipment update is never
 * held up by email. Without `force`, an email already sent is not sent again; `force` resends.
 */
export async function notifyOrder(
  orderId: string,
  kind: EmailKind,
  opts: { force?: boolean; config?: MailConfig; fetchImpl?: typeof fetch } = {},
): Promise<NotifyResult> {
  const c = opts.config ?? mailConfig();
  try {
    if (!mailConfigured(c)) return { status: "not_configured", kind };
    const order = await db.order.findUnique({ where: { id: orderId }, include: orderInclude });
    if (!order) return { status: "not_found", kind };
    const to = order.customer?.email?.trim();
    if (!to) return { status: "no_email", kind };
    const field = FIELD[kind];
    if (!opts.force) {
      // Claim first, so two runs at once (webhook + capture, or two workers) send only one email.
      const claimed = await db.order.updateMany({
        where: { id: orderId, [field]: null },
        data: { [field]: new Date() },
      });
      if (claimed.count !== 1) return { status: "already_sent", kind };
    }
    const website = await db.website.findUnique({ where: { id: order.websiteId } });
    const data: OrderEmailData = {
      storeName: website?.name || "Chambelli",
      storeDomain: website?.domain ? bareDomain(website.domain) : "chambelli.com",
      orderNumber: order.orderNumber,
      customerName: order.customer?.name ?? order.shippingAddress.name,
      currency: order.currency,
      items: order.items.map((i) => ({
        title: i.title,
        quantity: i.quantity,
        unitPrice: Number(i.unitPrice),
      })),
      subtotal: Number(order.subtotal),
      discount: Number(order.discountTotal),
      shipping: Number(order.shippingTotal),
      tax: Number(order.taxTotal),
      total: Number(order.total),
      address: order.shippingAddress,
      ...tracking(order.fulfillments),
      helpEmail: c.replyTo,
    };
    const email = renderEmail(kind, data);
    try {
      await sendEmail(
        { to, toName: data.customerName, fromName: data.storeName, tag: `order-${kind}`, ...email },
        c,
        opts.fetchImpl,
      );
    } catch (e) {
      // Not sent: free the claim so the next run tries again.
      if (!opts.force)
        await db.order.updateMany({ where: { id: orderId }, data: { [field]: null } });
      throw e;
    }
    if (opts.force)
      await db.order.update({ where: { id: orderId }, data: { [field]: new Date() } });
    return { status: "sent", kind, to };
  } catch (e) {
    const error = e instanceof Error ? e.message : "unknown";
    console.error(`Order email (${kind}) failed for ${orderId}:`, error);
    return { status: "failed", kind, error };
  }
}

export interface ShipmentUpdate {
  state: "shipped" | "delivered";
  trackingNumber?: string | null;
  carrier?: string | null;
  trackingUrl?: string | null;
  /** CJ's order id, recorded on the order's CJ fulfillment. */
  cjOrderId?: string | null;
}

const BEFORE_SHIPPED: OrderStatus[] = [
  OrderStatus.PAID,
  OrderStatus.READY_FOR_FULFILLMENT,
  OrderStatus.SUBMITTED_TO_SUPPLIER,
  OrderStatus.PROCESSING,
];

/**
 * Records that an order shipped or was delivered (from CJ or by hand in the hub), moves the
 * order's status on and sends the matching email once. A delivered order never gets a
 * "shipped" email afterwards.
 */
export async function applyShipment(orderId: string, u: ShipmentUpdate) {
  const order = await db.order.findUnique({ where: { id: orderId }, include: orderInclude });
  if (!order) throw new Error("ORDER_NOT_FOUND");
  if (
    order.status === OrderStatus.PENDING_PAYMENT ||
    order.status === OrderStatus.CANCELED ||
    order.status === OrderStatus.CANCELLATION_REQUESTED
  )
    throw new Error("ORDER_NOT_SHIPPABLE");

  const hasCj = order.items.some((i) => i.supplierType === SupplierType.CJ);
  const existing =
    order.fulfillments.find((f) => f.provider === FulfillmentProvider.CJ) ?? order.fulfillments[0];
  const fields = {
    status: u.state === "shipped" ? "SHIPPED" : "DELIVERED",
    ...(u.trackingNumber ? { trackingNumber: u.trackingNumber.trim() } : {}),
    ...(u.carrier ? { carrier: u.carrier.trim() } : {}),
    ...(u.trackingUrl ? { trackingUrl: u.trackingUrl.trim() } : {}),
    ...(u.cjOrderId ? { supplierOrderId: u.cjOrderId.trim() } : {}),
  };
  if (existing) await db.fulfillment.update({ where: { id: existing.id }, data: fields });
  else
    await db.fulfillment.create({
      data: {
        orderId,
        provider: hasCj ? FulfillmentProvider.CJ : FulfillmentProvider.INTERNAL,
        ...fields,
      },
    });

  if (u.state === "shipped") {
    if (BEFORE_SHIPPED.includes(order.status))
      await db.order.update({ where: { id: orderId }, data: { status: OrderStatus.SHIPPED } });
    // Once it's delivered, a late "shipped" email would only confuse.
    if (order.deliveredEmailAt || order.status === OrderStatus.DELIVERED)
      return { status: order.status, email: null };
    return { status: OrderStatus.SHIPPED, email: await notifyOrder(orderId, "shipped") };
  }
  if (order.status !== OrderStatus.DELIVERED)
    await db.order.update({ where: { id: orderId }, data: { status: OrderStatus.DELIVERED } });
  return { status: OrderStatus.DELIVERED, email: await notifyOrder(orderId, "delivered") };
}

/** Orders still on their way to the customer, checked against CJ. */
const OPEN: OrderStatus[] = [...BEFORE_SHIPPED, OrderStatus.SHIPPED];

export interface ShipmentCheckSummary {
  checked: number;
  foundInCj: number;
  shipped: number;
  delivered: number;
  cancelledInCj: string[];
  emailsSent: number;
  errors: number;
}

/**
 * Asks CJ about every open website order with CJ items (last 90 days): records CJ's order id and
 * tracking, and sends the shipped / delivered emails. An order is found in CJ by the CJ order id
 * saved on it in the hub, or by its own order number (CH-...) if that was used in CJ.
 */
export async function checkShipments(
  cj: CJConnector,
  opts: { delayMs?: number; days?: number } = {},
): Promise<ShipmentCheckSummary> {
  const delayMs = opts.delayMs ?? 1100; // CJ allows about one request per second
  const since = new Date(Date.now() - (opts.days ?? 90) * 86_400_000);
  const orders = await db.order.findMany({
    where: {
      status: { in: OPEN },
      createdAt: { gte: since },
      items: { some: { supplierType: SupplierType.CJ } },
    },
    include: { fulfillments: true },
    orderBy: { createdAt: "asc" },
  });
  const s: ShipmentCheckSummary = {
    checked: 0,
    foundInCj: 0,
    shipped: 0,
    delivered: 0,
    cancelledInCj: [],
    emailsSent: 0,
    errors: 0,
  };
  let calls = 0;
  for (const o of orders) {
    s.checked++;
    const cjF = o.fulfillments.find((f) => f.provider === FulfillmentProvider.CJ);
    const ids = [...new Set([cjF?.supplierOrderId, o.orderNumber].filter((x): x is string => !!x))];
    try {
      let detail = null;
      for (const id of ids) {
        if (calls++ > 0 && delayMs) await new Promise((r) => setTimeout(r, delayMs));
        detail = await cj.orderDetail(id);
        if (detail) break;
      }
      if (!detail) continue;
      s.foundInCj++;
      const cjOrderId = detail.orderId ?? cjF?.supplierOrderId ?? null;
      const st = detail.orderStatus ?? "";
      if (st === "DELIVERED" || (st === "SHIPPED" && detail.trackNumber)) {
        const state = st === "DELIVERED" ? "delivered" : "shipped";
        // Already recorded and emailed: nothing new to do.
        if (state === "shipped" && o.status === OrderStatus.SHIPPED && o.shippedEmailAt) continue;
        const r = await applyShipment(o.id, {
          state,
          trackingNumber: detail.trackNumber,
          carrier: detail.logisticName,
          trackingUrl: detail.trackingUrl,
          cjOrderId,
        });
        if (state === "shipped") s.shipped++;
        else s.delivered++;
        if (r.email?.status === "sent") s.emailsSent++;
        continue;
      }
      // Not shipped yet: remember the CJ order and its status so the hub shows it.
      const data = {
        status: st || "SUBMITTED",
        ...(cjOrderId ? { supplierOrderId: cjOrderId } : {}),
      };
      if (cjF) await db.fulfillment.update({ where: { id: cjF.id }, data });
      else
        await db.fulfillment.create({
          data: { orderId: o.id, provider: FulfillmentProvider.CJ, ...data },
        });
      if (st === "CANCELLED") {
        // A refund is a money decision, so the order itself is left for a person to handle.
        s.cancelledInCj.push(o.orderNumber);
        continue;
      }
      if (o.status === OrderStatus.PAID || o.status === OrderStatus.READY_FOR_FULFILLMENT)
        await db.order.update({
          where: { id: o.id },
          data: { status: OrderStatus.SUBMITTED_TO_SUPPLIER },
        });
    } catch (e) {
      s.errors++;
      console.error(
        `Shipment check failed for ${o.orderNumber}:`,
        e instanceof Error ? e.message : e,
      );
    }
  }
  return s;
}

/**
 * Safety net: sends the confirmation for paid orders from the last 3 days that don't have one yet
 * (e.g. Brevo was down at payment time, or emails were just switched on).
 */
export async function sendMissedConfirmations(days = 3): Promise<number> {
  if (!mailConfigured()) return 0;
  const orders = await db.order.findMany({
    where: {
      confirmationEmailAt: null,
      createdAt: { gte: new Date(Date.now() - days * 86_400_000) },
      status: {
        notIn: [
          OrderStatus.PENDING_PAYMENT,
          OrderStatus.CANCELED,
          OrderStatus.CANCELLATION_REQUESTED,
          OrderStatus.VALIDATION_REQUIRED,
        ],
      },
    },
    select: { id: true },
  });
  let sent = 0;
  for (const o of orders) if ((await notifyOrder(o.id, "confirmation")).status === "sent") sent++;
  return sent;
}

/** Sample data for test emails and previews. */
export function sampleOrderData(helpEmail: string): OrderEmailData {
  return {
    storeName: "ShopDress",
    storeDomain: "shopdress.us",
    orderNumber: "CH-20261206-TEST0001",
    customerName: "Sample Customer",
    currency: "USD",
    items: [
      { title: "Women's Knit Cardigan - Navy / M", quantity: 1, unitPrice: 24.99 },
      { title: "Kids' Winter Beanie - Red", quantity: 2, unitPrice: 7.5 },
    ],
    subtotal: 39.99,
    discount: 0,
    shipping: 0,
    tax: 0,
    total: 39.99,
    address: {
      name: "Sample Customer",
      line1: "1 Main Street",
      line2: null,
      city: "Boston",
      region: "MA",
      postalCode: "02108",
      country: "US",
    },
    trackingNumber: "9400111899223197428490",
    carrier: "USPS",
    trackingUrl: null,
    helpEmail,
  };
}

/** Sends all three emails with sample data to one address, so you can see them in a real inbox. */
export async function sendTestEmails(to: string, c: MailConfig = mailConfig()) {
  const data = sampleOrderData(c.replyTo);
  const out: Array<{ kind: EmailKind; ok: boolean; error?: string }> = [];
  for (const kind of ["confirmation", "shipped", "delivered"] as const) {
    const e = renderEmail(kind, data);
    try {
      await sendEmail(
        { to, fromName: data.storeName, tag: "order-test", ...e, subject: `[TEST] ${e.subject}` },
        c,
      );
      out.push({ kind, ok: true });
    } catch (err) {
      out.push({ kind, ok: false, error: err instanceof Error ? err.message : "unknown" });
    }
  }
  return out;
}
