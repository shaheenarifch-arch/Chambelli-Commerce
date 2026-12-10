import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  db,
  FulfillmentProvider,
  OrderStatus,
  PaymentProvider,
  SupplierType,
} from "@chambelli/database";
import { gulfFor, GULF_LIST, type GulfChapter } from "@chambelli/pricing";
import {
  applyShipment,
  checkShipments,
  mailConfig,
  mailConfigured,
  notifyOrder,
  sendMissedConfirmations,
  sendTestEmails,
} from "@chambelli/notifications";
import { cjClient, cjReady } from "../cj.js";
import { requireAdmin } from "../auth.js";
import { config } from "../config.js";
import { buildZambeelCsv, type ZambeelOrder } from "../zambeel.js";

/**
 * Website orders (admin only): paid orders from the Chambelli storefronts, their CJ order and
 * tracking, and the three customer emails (confirmed, shipped, delivered).
 * Help: docs/ORDER-EMAILS.md
 */
export async function orderRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin(config.adminApiKey));

  app.get("/v1/admin/orders", async () => {
    const orders = await db.order.findMany({
      where: { status: { not: OrderStatus.PENDING_PAYMENT } },
      include: {
        customer: { select: { email: true, name: true } },
        items: { select: { title: true, quantity: true, supplierType: true } },
        fulfillments: { orderBy: { updatedAt: "desc" } },
        // Brazil orders carry the shopper's CPF, to copy into the CJ order (docs/BR.md).
        shippingAddress: { select: { country: true, taxId: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const sites = await db.website.findMany({
      where: { id: { in: [...new Set(orders.map((o) => o.websiteId))] } },
      select: { id: true, name: true, domain: true },
    });
    const site = new Map(sites.map((s) => [s.id, s]));
    const c = mailConfig();
    return {
      email: { configured: mailConfigured(c), from: c.fromEmail, replyTo: c.replyTo },
      cjConfigured: cjReady(),
      orders: orders.map((o) => {
        const f =
          o.fulfillments.find((x) => x.provider === FulfillmentProvider.CJ) ?? o.fulfillments[0];
        return {
          id: o.id,
          orderNumber: o.orderNumber,
          createdAt: o.createdAt,
          status: o.status,
          site: site.get(o.websiteId)?.name ?? "",
          customerEmail: o.customer?.email ?? null,
          customerName: o.customer?.name ?? null,
          shipCountry: o.shippingAddress?.country ?? null,
          taxId: o.shippingAddress?.taxId ?? null,
          total: Number(o.total),
          currency: o.currency,
          items: o.items,
          cjOrderId: f?.supplierOrderId ?? null,
          cjStatus: f?.status ?? null,
          trackingNumber: f?.trackingNumber ?? null,
          carrier: f?.carrier ?? null,
          confirmationEmailAt: o.confirmationEmailAt,
          shippedEmailAt: o.shippedEmailAt,
          deliveredEmailAt: o.deliveredEmailAt,
        };
      }),
    };
  });

  const Id = z.object({ id: z.string().uuid() });

  /** Save the CJ order id for an order placed in the CJ dashboard, so tracking is picked up. */
  app.post("/v1/admin/orders/:id/cj", async (req) => {
    const { id } = Id.parse(req.params);
    const { cjOrderId } = z
      .object({
        cjOrderId: z
          .string()
          .trim()
          .min(5)
          .max(64)
          .regex(/^[A-Za-z0-9_-]+$/),
      })
      .parse(req.body);
    const order = await db.order.findUnique({ where: { id }, include: { fulfillments: true } });
    if (!order) throw new Error("ORDER_NOT_FOUND");
    const f = order.fulfillments.find((x) => x.provider === FulfillmentProvider.CJ);
    if (f)
      await db.fulfillment.update({ where: { id: f.id }, data: { supplierOrderId: cjOrderId } });
    else
      await db.fulfillment.create({
        data: {
          orderId: id,
          provider: FulfillmentProvider.CJ,
          status: "SUBMITTED",
          supplierOrderId: cjOrderId,
        },
      });
    if (order.status === OrderStatus.PAID || order.status === OrderStatus.READY_FOR_FULFILLMENT)
      await db.order.update({ where: { id }, data: { status: OrderStatus.SUBMITTED_TO_SUPPLIER } });
    return { ok: true };
  });

  /** Mark shipped by hand (with tracking): sends the "shipped" email once. */
  app.post("/v1/admin/orders/:id/shipped", async (req) => {
    const { id } = Id.parse(req.params);
    const b = z
      .object({
        trackingNumber: z.string().trim().min(4).max(64),
        carrier: z.string().trim().max(60).optional(),
      })
      .parse(req.body);
    const r = await applyShipment(id, { state: "shipped", ...b });
    return { status: r.status, email: r.email?.status ?? "skipped" };
  });

  /** Mark delivered by hand: sends the "delivered" email once. */
  app.post("/v1/admin/orders/:id/delivered", async (req) => {
    const { id } = Id.parse(req.params);
    const r = await applyShipment(id, { state: "delivered" });
    return { status: r.status, email: r.email?.status ?? "skipped" };
  });

  /** Send (or resend) one email for an order. */
  app.post("/v1/admin/orders/:id/email", async (req) => {
    const { id } = Id.parse(req.params);
    const { kind } = z
      .object({ kind: z.enum(["confirmation", "shipped", "delivered"]) })
      .parse(req.body);
    const r = await notifyOrder(id, kind, { force: true });
    return r.status === "failed" ? { status: r.status, error: r.error } : { status: r.status };
  });

  /** Run the CJ tracking check now (it also runs on its own every 12 hours). */
  app.post("/v1/admin/orders/check", async () => {
    if (!cjReady()) throw new Error("CJ_NOT_CONFIGURED");
    const summary = await checkShipments(cjClient());
    const confirmations = await sendMissedConfirmations();
    return { ...summary, confirmations };
  });

  /**
   * Zambeel order file (Saudi Arabia / UAE, docs/SA-AE.md). Orders waiting for Zambeel: placed
   * (cash on delivery) or paid by card, with Zambeel items, not yet marked as sent to Zambeel.
   */
  async function zambeelWaiting(chapter: GulfChapter, ids?: string[], before?: Date) {
    const sites = await db.website.findMany({
      where: { market: chapter.market },
      select: { id: true },
    });
    return db.order.findMany({
      where: {
        websiteId: { in: sites.map((x) => x.id) },
        status: { in: [OrderStatus.READY_FOR_FULFILLMENT, OrderStatus.PAID] },
        items: { some: { supplierType: SupplierType.ZAMBEEL } },
        fulfillments: { none: { provider: FulfillmentProvider.ZAMBEEL } },
        ...(ids ? { id: { in: ids } } : {}),
        // The file holds exactly the orders the hub listed (none placed after the page loaded).
        ...(before ? { createdAt: { lte: before } } : {}),
      },
      include: {
        shippingAddress: true,
        items: true,
        payments: { select: { provider: true } },
      },
      orderBy: { createdAt: "asc" },
      take: 500,
    });
  }

  const Market = z.object({
    market: z
      .string()
      .toUpperCase()
      .refine((m) => !!gulfFor(m), "not a Gulf market"),
  });

  /** Waiting orders per Gulf market, for the hub's Orders page. */
  app.get("/v1/admin/zambeel/summary", async () => ({
    asOf: new Date().toISOString(),
    markets: await Promise.all(
      GULF_LIST.map(async (c) => {
        const waiting = await zambeelWaiting(c);
        return {
          market: c.market,
          name: c.name,
          currency: c.currency,
          orders: waiting.map((o) => ({
            id: o.id,
            orderNumber: o.orderNumber,
            total: Number(o.total),
            cashOnDelivery: o.payments.some((p) => p.provider === PaymentProvider.COD),
          })),
        };
      }),
    ),
  }));

  /** The CSV to upload in Zambeel's portal (Orders → Bulk upload orders). */
  app.get("/v1/admin/zambeel/:market/orders.csv", async (req, reply) => {
    const chapter = gulfFor(Market.parse(req.params).market)!;
    const { before } = z.object({ before: z.coerce.date().optional() }).parse(req.query);
    const orders = await zambeelWaiting(chapter, undefined, before);
    const variants = await db.productVariant.findMany({
      where: { id: { in: orders.flatMap((o) => o.items.map((i) => i.variantId)) } },
      select: { id: true, supplierVariantId: true },
    });
    const zsku = new Map(variants.map((v) => [v.id, v.supplierVariantId]));
    const rows: ZambeelOrder[] = orders.map((o) => ({
      orderNumber: o.orderNumber,
      name: o.shippingAddress.name,
      line1: o.shippingAddress.line1,
      line2: o.shippingAddress.line2,
      region: o.shippingAddress.region,
      postalCode: o.shippingAddress.postalCode,
      city: o.shippingAddress.city,
      phone: o.shippingAddress.phone,
      discount: Number(o.discountTotal),
      total: Number(o.total),
      cashOnDelivery: o.payments.some((p) => p.provider === PaymentProvider.COD),
      lines: o.items
        .filter((i) => i.supplierType === SupplierType.ZAMBEEL)
        .map((i) => ({
          title: i.title,
          quantity: i.quantity,
          unitPrice: Number(i.unitPrice),
          zambeelSku: zsku.get(i.variantId) ?? null,
        })),
    }));
    const file = buildZambeelCsv(chapter, rows);
    if (file.skipped.length)
      req.log.warn({ skipped: file.skipped }, "Zambeel order file: lines without a Zambeel SKU");
    return reply
      .header("content-type", "text/csv; charset=utf-8")
      .header("x-zambeel-rows", String(file.rows))
      .header("x-zambeel-skipped", String(file.skipped.length))
      .send(file.csv);
  });

  /**
   * After uploading the file in Zambeel: marks those orders as sent to Zambeel, so the next file
   * leaves them out. Only the order ids given (the ones the hub listed), never newer orders.
   */
  app.post("/v1/admin/zambeel/:market/sent", async (req) => {
    const chapter = gulfFor(Market.parse(req.params).market)!;
    const { orderIds } = z
      .object({ orderIds: z.array(z.string().uuid()).min(1).max(500) })
      .parse(req.body);
    const orders = await zambeelWaiting(chapter, orderIds);
    for (const o of orders) {
      await db.fulfillment.create({
        data: { orderId: o.id, provider: FulfillmentProvider.ZAMBEEL, status: "SENT_TO_ZAMBEEL" },
      });
      await db.order.update({
        where: { id: o.id },
        data: { status: OrderStatus.SUBMITTED_TO_SUPPLIER },
      });
    }
    return { updated: orders.length };
  });

  /** All three emails with sample data, to one inbox. */
  app.post("/v1/admin/orders/test-email", async (req) => {
    const { to } = z.object({ to: z.string().trim().email().max(254) }).parse(req.body);
    if (!mailConfigured()) throw new Error("MAIL_NOT_CONFIGURED");
    return { results: await sendTestEmails(to) };
  });
}
