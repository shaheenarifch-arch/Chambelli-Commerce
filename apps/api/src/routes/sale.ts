import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "@chambelli/database";
import {
  applySale,
  endDueSales,
  pickGifts,
  salePrices,
  type GiftCandidate,
} from "@chambelli/pricing";
import { requireAdmin } from "../auth.js";
import { config } from "../config.js";
import { clearCatalogCache, getCatalog } from "../catalog.js";

/**
 * Store sale (admin only), Christmas 2026: Chambelli picks about 50 gifts from the products live on
 * shopdress.us and chambelli.com/us, you untick any you don't want, then press Start. Sale prices
 * keep a 15% share (regular 30%) and show the regular price crossed out; the sale ends on its own
 * at the end of Jan 1, 2027 (Boston time). Help: docs/CHRISTMAS-SALE.md
 */
export const CHRISTMAS_SALE = {
  slug: "christmas-2026",
  name: "Christmas Sale",
  marginPercent: 15,
  /** 11:59:59 pm, Jan 1 2027, Boston (EST, UTC-5). */
  endsAt: new Date("2027-01-02T04:59:59Z"),
  picks: 50,
};

/** Cheapest active US option of each product, with its sale and regular price. */
async function usPrices(productIds: string[], marginPercent: number) {
  const variants = await db.productVariant.findMany({
    where: {
      productId: { in: productIds },
      currency: "USD",
      warehouse: "US",
      active: true,
      quantity: { gt: 0 },
    },
    select: { productId: true, cost: true, shippingCost: true, price: true },
  });
  const out = new Map<string, { price: number; regular: number; sale: number } | null>();
  for (const v of variants) {
    const p = salePrices(Number(v.cost), Number(v.shippingCost), marginPercent);
    const seen = out.get(v.productId);
    if (!p) {
      if (!out.has(v.productId)) out.set(v.productId, null);
      continue;
    }
    if (!seen || p.sale < seen.sale) out.set(v.productId, { price: Number(v.price), ...p });
  }
  return out;
}

export async function saleRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin(config.adminApiKey));

  const current = () =>
    db.sale.findUnique({
      where: { slug: CHRISTMAS_SALE.slug },
      include: {
        items: {
          include: { product: { select: { title: true, imageUrl: true, slug: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
    });

  /** The Christmas sale with its products and their regular and sale prices. */
  app.get("/v1/admin/sale", async () => {
    const sale = await current();
    if (!sale) return { sale: null, items: [] };
    const prices = await usPrices(
      sale.items.map((i) => i.productId),
      Number(sale.marginPercent),
    );
    return {
      sale: {
        name: sale.name,
        marginPercent: Number(sale.marginPercent),
        live: sale.live && !sale.endedAt,
        startsAt: sale.startsAt,
        endsAt: sale.endsAt,
        endedAt: sale.endedAt,
      },
      items: sale.items.map((i) => ({
        productId: i.productId,
        group: i.group,
        included: i.included,
        title: i.product.title,
        imageUrl: i.product.imageUrl,
        slug: i.product.slug,
        prices: prices.get(i.productId) ?? null,
      })),
    };
  });

  /**
   * (Re)pick the gifts: the best-scoring live US products across jewelry, winter wear, kids,
   * beauty and home, only ones the 15% share actually makes cheaper. Not while the sale is live.
   */
  app.post("/v1/admin/sale/pick", async (_req, reply) => {
    const existing = await db.sale.findUnique({ where: { slug: CHRISTMAS_SALE.slug } });
    if (existing?.live && !existing.endedAt) return reply.code(409).send({ error: "SALE_LIVE" });
    if (existing?.endedAt) return reply.code(409).send({ error: "SALE_ENDED" });
    clearCatalogCache();
    const catalog = await getCatalog("us");
    const prices = await usPrices(
      catalog.products.map((p) => p.id),
      CHRISTMAS_SALE.marginPercent,
    );
    // The catalog comes sorted best score first; keep that order as the score.
    const candidates: GiftCandidate[] = catalog.products
      .filter((p) => prices.get(p.id))
      .map((p, i, all) => ({
        id: p.id,
        title: p.title,
        department: p.department,
        score: all.length - i,
      }));
    const picks = pickGifts(candidates, CHRISTMAS_SALE.picks);
    if (!picks.length) return reply.code(422).send({ error: "NO_GIFTS_FOUND" });
    const sale = await db.sale.upsert({
      where: { slug: CHRISTMAS_SALE.slug },
      create: {
        slug: CHRISTMAS_SALE.slug,
        name: CHRISTMAS_SALE.name,
        marginPercent: CHRISTMAS_SALE.marginPercent,
        endsAt: CHRISTMAS_SALE.endsAt,
      },
      update: {},
    });
    await db.$transaction([
      db.saleItem.deleteMany({ where: { saleId: sale.id } }),
      db.saleItem.createMany({
        data: picks.map((p) => ({ saleId: sale.id, productId: p.id, group: p.group })),
      }),
    ]);
    return { picked: picks.length };
  });

  /** Tick or untick products (works while live too: unticked ones go back to full price). */
  app.post("/v1/admin/sale/items", async (req) => {
    const b = z
      .object({ productIds: z.array(z.string().uuid()).min(1).max(100), included: z.boolean() })
      .parse(req.body);
    const sale = await db.sale.findUniqueOrThrow({ where: { slug: CHRISTMAS_SALE.slug } });
    const r = await db.saleItem.updateMany({
      where: { saleId: sale.id, productId: { in: b.productIds } },
      data: { included: b.included },
    });
    if (sale.live && !sale.endedAt) {
      await applySale(b.productIds);
      clearCatalogCache();
    }
    return { updated: r.count };
  });

  /** Start: sale prices go live now on shopdress.us and chambelli.com/us. */
  app.post("/v1/admin/sale/start", async (_req, reply) => {
    const sale = await db.sale.findUnique({
      where: { slug: CHRISTMAS_SALE.slug },
      include: { _count: { select: { items: { where: { included: true } } } } },
    });
    if (!sale) return reply.code(404).send({ error: "PICK_FIRST" });
    if (sale.endedAt) return reply.code(409).send({ error: "SALE_ENDED" });
    if (!sale._count.items) return reply.code(422).send({ error: "NO_ITEMS_TICKED" });
    if (sale.endsAt <= new Date()) return reply.code(409).send({ error: "SALE_ENDED" });
    await db.sale.update({
      where: { id: sale.id },
      data: { live: true, startsAt: sale.startsAt ?? new Date() },
    });
    const changed = await applySale();
    clearCatalogCache();
    return { started: true, pricesChanged: changed };
  });

  /** End now: every sale price goes back to the regular price straight away. */
  app.post("/v1/admin/sale/end", async (_req, reply) => {
    const sale = await db.sale.findUnique({ where: { slug: CHRISTMAS_SALE.slug } });
    if (!sale?.live || sale.endedAt) return reply.code(409).send({ error: "SALE_NOT_LIVE" });
    const now = new Date();
    await db.sale.update({ where: { id: sale.id }, data: { endsAt: now } });
    const restored = await endDueSales(now);
    clearCatalogCache();
    return { ended: true, pricesRestored: restored };
  });
}
