import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db, ProductStatus } from "@chambelli/database";
import { CJConnector, syncUsVariants } from "@chambelli/cj";
import {
  usPrice,
  ukPrice,
  dePrice,
  ending99,
  chapterFor,
  chapterPrice,
  chapterSettings,
  CHAPTER_CURRENCIES,
  gulfFor,
  GULF_CURRENCIES,
  type WarehouseChapter,
} from "@chambelli/pricing";
import { requireAdmin } from "../auth.js";
import { cjClient, cjReady } from "../cj.js";
import { config } from "../config.js";

/**
 * Website carousels (admin only): see each site's products and approve them in bulk.
 * Approving prices a product at the US share (5% until Mar 8, 2027, then 30%; pricing/us.ts) with US shipping included, sets its
 * stock from CJ's US warehouse, and makes it ACTIVE so the site's carousel shows it.
 * UK sites (market "UK", docs/UK.md) are priced in GBP from CJ's UK warehouse instead, and
 * Germany sites (market "DE", docs/DE.md) in EUR from CJ's German warehouse, and Mexico/Australia
 * department sources (market "MX"/"AU", docs/MX-AU.md) in MXN/AUD from that country's warehouse.
 * Saudi Arabia and UAE sources (market "SA"/"AE", docs/SA-AE.md) come from Zambeel, already priced
 * in SAR/AED by the Zambeel sync: approving only switches them on.
 */
const PLACEMENT = "article-footer";

/**
 * Markets whose products are already priced in the local currency by their own sync, so Approve
 * only switches them on: Saudi Arabia/UAE/Pakistan (Zambeel) and Canada (CJ Canada warehouses,
 * canada.ts; Dec 9, 2026). Help: docs/SA-AE.md, docs/CHAMBELLI-COM.md
 */
const prePriced = (market: string | null | undefined) => market === "CA" || !!gulfFor(market);
/**
 * True when a product is known to have no stock for this site (Dec 9, 2026): every price in the
 * site's currency has 0 in stock, or (US sites) CJ's US warehouse is out. Such products are not
 * shown or counted as waiting for approval. A product with no price yet in the site's currency
 * (stock not checked yet) still waits. Same test as the Carousels page.
 */
function noStock(
  s: { market: string | null; currency: string },
  p: { status: ProductStatus; variants: Array<{ currency: string; quantity: number }> },
) {
  const local = p.variants.filter((v) => v.currency === s.currency);
  if (local.length && local.every((v) => v.quantity <= 0)) return true;
  const us =
    s.market !== "UK" && s.market !== "DE" && !chapterFor(s.market) && !prePriced(s.market);
  return us && p.status === ProductStatus.OUT_OF_STOCK;
}
const CJ_DELAY_MS = 1100;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function siteRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAdmin(config.adminApiKey));
  const approving = new Set<string>();

  /** Each site with how many products are live, waiting, and removed. */
  app.get("/v1/admin/sites", async () => {
    const sites = await db.website.findMany({ orderBy: { name: "asc" } });
    const rows = await db.productAssignment.findMany({
      where: { placement: PLACEMENT },
      select: {
        websiteId: true,
        active: true,
        product: {
          select: {
            status: true,
            variants: {
              where: {
                currency: {
                  in: ["USD", "GBP", "EUR", "CAD", ...CHAPTER_CURRENCIES, ...GULF_CURRENCIES],
                },
              },
              select: { currency: true, pendingPrice: true, active: true, quantity: true },
            },
          },
        },
      },
    });
    return sites.map((s) => {
      const mine = rows.filter((r) => r.websiteId === s.id);
      // A UK/Germany product is live only once it has an in-stock GBP/EUR price (set by approval).
      const isLive = (r: (typeof mine)[number]) =>
        r.active &&
        r.product.status === ProductStatus.ACTIVE &&
        // Every site (US included, Dec 11, 2026) needs an in-stock price in its currency,
        // the same rule the shop's catalog uses, so 0-stock items are not counted as live.
        r.product.variants.some((v) => v.currency === s.currency && v.active && v.quantity > 0);
      return {
        ...s,
        live: mine.filter(isLive).length,
        // Products known to have no stock (Dec 9, 2026) are not counted as waiting.
        waiting: mine.filter((r) => r.active && !isLive(r) && !noStock(s, r.product)).length,
        removed: mine.filter((r) => !r.active).length,
        // New CJ prices waiting for your OK on live products (UK and Germany sites).
        priceChanges: mine.filter(
          (r) =>
            isLive(r) &&
            r.product.variants.some(
              (v) =>
                v.currency === s.currency && v.active && v.quantity > 0 && v.pendingPrice !== null,
            ),
        ).length,
        approving: approving.has(s.id),
      };
    });
  });

  app.get("/v1/admin/sites/:slug/products", async (req) => {
    const { slug } = z.object({ slug: z.string().max(80) }).parse(req.params);
    const site = await db.website.findUniqueOrThrow({ where: { slug } });
    const rows = await db.productAssignment.findMany({
      where: { websiteId: site.id, placement: PLACEMENT },
      include: {
        product: {
          include: {
            variants: { where: { currency: site.currency } },
            supplierProducts: { select: { supplierPrice: true, supplierProductId: true } },
          },
        },
      },
      orderBy: [{ active: "desc" }, { priority: "desc" }],
    });
    return { site, rows };
  });

  /**
   * Approve products for a site (all waiting ones, or the ids given). Runs in the
   * background because CJ allows one stock lookup per second.
   */
  app.post("/v1/admin/sites/:slug/approve", async (req, reply) => {
    const { slug } = z.object({ slug: z.string().max(80) }).parse(req.params);
    const body = z
      .object({ productIds: z.array(z.string().uuid()).max(50).optional() })
      .parse(req.body ?? {});
    const site = await db.website.findUniqueOrThrow({ where: { slug } });
    // Saudi Arabia/UAE/Pakistan (Zambeel, docs/SA-AE.md) and Canada (CJ Canada warehouses, priced
    // in CAD by the Canada sync): no CJ lookup needed, prices come from the sync.
    if (prePriced(site.market)) {
      if (approving.has(site.id)) return reply.code(202).send({ started: false, running: true });
      approving.add(site.id);
      try {
        const count = await approveGulf(site, body.productIds);
        return reply.code(202).send({ started: true, count });
      } finally {
        approving.delete(site.id);
      }
    }
    if (!cjReady()) throw new Error("CJ_NOT_CONFIGURED");
    const uk = site.market === "UK";
    const de = site.market === "DE";
    const chapter = chapterFor(site.market);
    const shipping = config.sites.usShippingCost;
    if (!uk && !de && !chapter && shipping === null) throw new Error("SITE_SHIPPING_COST_NOT_SET");
    if (chapter && !chapterSettings(chapter, process.env))
      throw new Error(`${chapter.market}_PRICING_NOT_SET`);
    if (uk && (config.uk.usdToGbpRate === null || config.uk.shippingGbp === null))
      throw new Error("UK_PRICING_NOT_SET");
    if (de && (config.de.usdToEurRate === null || config.de.shippingEur === null))
      throw new Error("DE_PRICING_NOT_SET");
    if (approving.has(site.id)) return reply.code(202).send({ started: false, running: true });

    const rows = await db.productAssignment.findMany({
      where: {
        websiteId: site.id,
        placement: PLACEMENT,
        active: true,
        // UK/Germany: waiting until it is ACTIVE with an in-stock GBP/EUR price — the same test
        // the carousel page uses for "live", so Approve picks up exactly what it shows as waiting
        // (including drafts that already have a GBP/EUR price).
        product:
          uk || de || chapter
            ? {
                OR: [
                  { status: { not: ProductStatus.ACTIVE } },
                  {
                    variants: {
                      none: { currency: site.currency, active: true, quantity: { gt: 0 } },
                    },
                  },
                ],
              }
            : { status: { not: ProductStatus.ACTIVE } },
        ...(body.productIds ? { productId: { in: body.productIds } } : {}),
        // Skip products known to have no stock (Dec 9, 2026): the page no longer shows them as
        // waiting. The daily sync brings them back when CJ has stock again.
        AND: [
          ...(uk || de || chapter
            ? []
            : [{ product: { status: { not: ProductStatus.OUT_OF_STOCK } } }]),
          {
            product: {
              OR: [
                { variants: { none: { currency: site.currency } } },
                { variants: { some: { currency: site.currency, quantity: { gt: 0 } } } },
              ],
            },
          },
        ],
      },
      include: { product: { include: { supplierProducts: true } } },
      take: 50,
    });
    const cj = cjClient();
    approving.add(site.id);
    if (uk) {
      void approveUk(cj, rows, req.log).finally(() => approving.delete(site.id));
      return reply.code(202).send({ started: true, count: rows.length });
    }
    if (de) {
      void approveDe(cj, rows, req.log).finally(() => approving.delete(site.id));
      return reply.code(202).send({ started: true, count: rows.length });
    }
    if (chapter) {
      void approveChapter(cj, chapter, rows, req.log).finally(() => approving.delete(site.id));
      return reply.code(202).send({ started: true, count: rows.length });
    }
    const usShipping = shipping as number; // checked above for US sites
    void (async () => {
      for (const [i, r] of rows.entries()) {
        try {
          const sp = r.product.supplierProducts[0];
          const cost = sp ? Number(sp.supplierPrice) : 0;
          if (!sp || !(cost > 0)) continue;
          if (i > 0) await sleep(CJ_DELAY_MS);
          // One option per CJ size/colour, each with its own price, photo and US stock.
          const stock = await syncUsVariants(
            cj,
            {
              productId: r.productId,
              productSku: r.product.sku,
              pid: sp.supplierProductId,
              fallbackCost: cost,
              shipping: usShipping,
            },
            (c) => usPrice(c, usShipping),
          );
          await db.product.update({
            where: { id: r.productId },
            data: { status: stock > 0 ? ProductStatus.ACTIVE : ProductStatus.OUT_OF_STOCK },
          });
        } catch (e) {
          req.log.warn({ err: e, productId: r.productId }, "site approval failed for product");
        }
      }
    })().finally(() => approving.delete(site.id));
    return reply.code(202).send({ started: true, count: rows.length });
  });

  /**
   * Price hold (UK and Germany sites): accept or turn down the new CJ prices waiting on the
   * given variants. Accepting makes the new price live; turning it down keeps the current price
   * and the sync won't offer that same price again.
   */
  app.post("/v1/admin/sites/:slug/prices", async (req) => {
    const { slug } = z.object({ slug: z.string().max(80) }).parse(req.params);
    const b = z
      .object({ variantIds: z.array(z.string().uuid()).min(1).max(50), accept: z.boolean() })
      .parse(req.body);
    const site = await db.website.findUniqueOrThrow({ where: { slug } });
    const variants = await db.productVariant.findMany({
      where: {
        id: { in: b.variantIds },
        currency: site.currency,
        pendingPrice: { not: null },
        product: { assignments: { some: { websiteId: site.id, placement: PLACEMENT } } },
      },
      select: { id: true, pendingPrice: true },
    });
    for (const v of variants)
      await db.productVariant.update({
        where: { id: v.id },
        data: b.accept
          ? {
              price: v.pendingPrice!,
              pendingPrice: null,
              pendingPriceAt: null,
              declinedPrice: null,
            }
          : { declinedPrice: v.pendingPrice, pendingPrice: null, pendingPriceAt: null },
      });
    return { updated: variants.length };
  });

  /** Take products off a site's carousel (or put them back). */
  app.post("/v1/admin/sites/:slug/assignments", async (req) => {
    const { slug } = z.object({ slug: z.string().max(80) }).parse(req.params);
    const b = z
      .object({ productIds: z.array(z.string().uuid()).min(1).max(50), active: z.boolean() })
      .parse(req.body);
    const site = await db.website.findUniqueOrThrow({ where: { slug } });
    const r = await db.productAssignment.updateMany({
      where: { websiteId: site.id, placement: PLACEMENT, productId: { in: b.productIds } },
      data: { active: b.active },
    });
    return { updated: r.count };
  });
}

/**
 * Saudi Arabia / UAE approval (Zambeel): the sync already priced every colour/size in SAR/AED, so
 * approving takes any price waiting for your OK and makes the product ACTIVE when it has stock
 * in this currency. Products Zambeel has run out of stay waiting. Help: docs/SA-AE.md
 */
async function approveGulf(
  site: { id: string; currency: string },
  productIds?: string[],
): Promise<number> {
  const rows = await db.productAssignment.findMany({
    where: {
      websiteId: site.id,
      placement: PLACEMENT,
      active: true,
      product: {
        OR: [
          { status: { not: ProductStatus.ACTIVE } },
          { variants: { none: { currency: site.currency, active: true, quantity: { gt: 0 } } } },
        ],
      },
      ...(productIds ? { productId: { in: productIds } } : {}),
    },
    select: { productId: true },
    take: 50,
  });
  let approved = 0;
  for (const r of rows) {
    const variants = await db.productVariant.findMany({
      where: { productId: r.productId, currency: site.currency, active: true },
    });
    if (!variants.some((v) => v.quantity > 0)) continue;
    for (const v of variants.filter((x) => x.pendingPrice !== null))
      await db.productVariant.update({
        where: { id: v.id },
        data: {
          price: v.pendingPrice!,
          pendingPrice: null,
          pendingPriceAt: null,
          declinedPrice: null,
        },
      });
    await db.product.update({
      where: { id: r.productId },
      data: { status: ProductStatus.ACTIVE },
    });
    approved++;
  }
  return approved;
}

type ApprovalRow = {
  productId: string;
  product: {
    sku: string;
    status: ProductStatus;
    hasOptions: boolean;
    supplierProducts: Array<{
      supplierProductId: string;
      supplierPrice: unknown;
      country: string | null;
    }>;
  };
};

/**
 * UK approval: GBP price from the CJ UK-warehouse cost (30% margin + UK shipping + VAT if set),
 * stock from CJ's UK warehouse. Only the GBP variant goes live; the product's US status is left
 * alone unless it was still a draft. Products with no UK stock stay waiting.
 */
async function approveUk(
  cj: CJConnector,
  rows: ApprovalRow[],
  log: { warn: (o: object, m: string) => void },
) {
  const { usdToGbpRate, shippingGbp, minMarginPercent, vatPercent } = config.uk;
  for (const [i, r] of rows.entries()) {
    try {
      const sp =
        r.product.supplierProducts.find((p) => p.country === "GB") ?? r.product.supplierProducts[0];
      const costUsd = sp ? Number(sp.supplierPrice) : 0;
      const priced = ukPrice(costUsd, shippingGbp!, usdToGbpRate!, minMarginPercent, vatPercent);
      if (!sp || !priced) continue;
      if (i > 0) await sleep(CJ_DELAY_MS);
      const stock = await cj.warehouseStock(sp.supplierProductId, "GB");
      const price = ending99(priced.price);
      const sku = `${r.product.sku}-UK`;
      await db.productVariant.upsert({
        where: { sku },
        create: {
          productId: r.productId,
          sku,
          name: "Ships from the UK",
          cost: priced.cost,
          shippingCost: priced.shipping,
          price,
          currency: "GBP",
          warehouse: "GB",
          quantity: stock,
        },
        update: {
          cost: priced.cost,
          shippingCost: priced.shipping,
          price,
          // Approving sets a fresh price, so any held price change is settled.
          pendingPrice: null,
          pendingPriceAt: null,
          declinedPrice: null,
          quantity: stock,
          active: !r.product.hasOptions,
        },
      });
      if (stock > 0 && r.product.status !== ProductStatus.ACTIVE)
        await db.product.update({
          where: { id: r.productId },
          data: { status: ProductStatus.ACTIVE },
        });
    } catch (e) {
      log.warn({ err: e, productId: r.productId }, "UK site approval failed for product");
    }
  }
}

/**
 * Germany approval (docs/DE.md): EUR price from the CJ cost (30% margin + German delivery + VAT if
 * set), stock from CJ's German warehouse. Only the EUR variant goes live; the product's US status
 * is left alone unless it was still a draft. Products with no German stock stay waiting.
 */
async function approveDe(
  cj: CJConnector,
  rows: ApprovalRow[],
  log: { warn: (o: object, m: string) => void },
) {
  const { usdToEurRate, shippingEur, minMarginPercent, vatPercent } = config.de;
  for (const [i, r] of rows.entries()) {
    try {
      const sp =
        r.product.supplierProducts.find((p) => p.country === "DE") ?? r.product.supplierProducts[0];
      const costUsd = sp ? Number(sp.supplierPrice) : 0;
      const priced = dePrice(costUsd, shippingEur!, usdToEurRate!, minMarginPercent, vatPercent);
      if (!sp || !priced) continue;
      if (i > 0) await sleep(CJ_DELAY_MS);
      const stock = await cj.warehouseStock(sp.supplierProductId, "DE");
      const price = ending99(priced.price);
      const sku = `${r.product.sku}-DE`;
      await db.productVariant.upsert({
        where: { sku },
        create: {
          productId: r.productId,
          sku,
          name: "Ships from Germany",
          cost: priced.cost,
          shippingCost: priced.shipping,
          price,
          currency: "EUR",
          warehouse: "DE",
          quantity: stock,
        },
        update: {
          cost: priced.cost,
          shippingCost: priced.shipping,
          price,
          // Approving sets a fresh price, so any held price change is settled.
          pendingPrice: null,
          pendingPriceAt: null,
          declinedPrice: null,
          quantity: stock,
          active: !r.product.hasOptions,
        },
      });
      if (stock > 0 && r.product.status !== ProductStatus.ACTIVE)
        await db.product.update({
          where: { id: r.productId },
          data: { status: ProductStatus.ACTIVE },
        });
    } catch (e) {
      log.warn({ err: e, productId: r.productId }, "Germany site approval failed for product");
    }
  }
}

/**
 * Mexico/Australia approval (docs/MX-AU.md): MXN/AUD price from the CJ cost (30% margin + local
 * delivery + GST/IVA if set), stock from CJ's warehouse in that country. Only that currency's
 * variant goes live; the product's US status is left alone unless it was still a draft.
 * Products with no stock in the country stay waiting.
 */
async function approveChapter(
  cj: CJConnector,
  chapter: WarehouseChapter,
  rows: ApprovalRow[],
  log: { warn: (o: object, m: string) => void },
) {
  const settings = chapterSettings(chapter, process.env);
  if (!settings) return;
  for (const [i, r] of rows.entries()) {
    try {
      const sp =
        r.product.supplierProducts.find((p) => p.country === chapter.country) ??
        r.product.supplierProducts[0];
      const costUsd = sp ? Number(sp.supplierPrice) : 0;
      const priced = chapterPrice(costUsd, settings);
      if (!sp || !priced) continue;
      if (i > 0) await sleep(CJ_DELAY_MS);
      const stock = await cj.warehouseStock(sp.supplierProductId, chapter.country);
      const price = chapter.shelfPrice(priced.price);
      const sku = `${r.product.sku}-${chapter.market}`;
      await db.productVariant.upsert({
        where: { sku },
        create: {
          productId: r.productId,
          sku,
          name: `Ships from ${chapter.shipsFrom}`,
          cost: priced.cost,
          shippingCost: priced.shipping,
          price,
          currency: chapter.currency,
          warehouse: chapter.country,
          quantity: stock,
        },
        update: {
          cost: priced.cost,
          shippingCost: priced.shipping,
          price,
          // Approving sets a fresh price, so any held price change is settled.
          pendingPrice: null,
          pendingPriceAt: null,
          declinedPrice: null,
          quantity: stock,
          active: !r.product.hasOptions,
        },
      });
      if (stock > 0 && r.product.status !== ProductStatus.ACTIVE)
        await db.product.update({
          where: { id: r.productId },
          data: { status: ProductStatus.ACTIVE },
        });
    } catch (e) {
      log.warn(
        { err: e, productId: r.productId },
        `${chapter.name} site approval failed for product`,
      );
    }
  }
}
