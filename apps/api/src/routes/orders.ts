import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db, FulfillmentProvider, OrderStatus } from "@chambelli/database";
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

  /** All three emails with sample data, to one inbox. */
  app.post("/v1/admin/orders/test-email", async (req) => {
    const { to } = z.object({ to: z.string().trim().email().max(254) }).parse(req.body);
    if (!mailConfigured()) throw new Error("MAIL_NOT_CONFIGURED");
    return { results: await sendTestEmails(to) };
  });
}
