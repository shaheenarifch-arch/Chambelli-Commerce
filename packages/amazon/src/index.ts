import { db, Prisma, AmazonListingState, AmazonOrderStatus } from "@chambelli/database";
import { sizeChartText, type CJConnector, type SizeChart } from "@chambelli/cj";
import {
  bulletsFromDescription,
  cjSkuFromSellerSku,
  cleanTitle,
  isCjSku,
  isParentSku,
  isPrintfulSku,
  newListingsFile,
  parseSkuLinks,
  parseAllListingsReport,
  planListing,
  priceEnding99,
  priceQuantityFile,
  sizeChartBullet,
  variationLayout,
  type AmazonSettings,
  type Marketplace,
} from "./rules.js";
import { cjOrderPayload, parseUnshippedOrdersReport, type OrderItem } from "./orders.js";
import {
  MARKETPLACE_IDS,
  itemsFromApi,
  orderFromApi,
  statusFromApi,
  type SpApiClient,
} from "./spapi.js";

export * from "./rules.js";
export * from "./orders.js";
export * from "./spapi.js";

const CJ_DELAY_MS = 1100; // CJ allows one request per second
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const n = (v: Prisma.Decimal | null | undefined) =>
  v === null || v === undefined ? null : Number(v);

export class AmazonService {
  constructor(private delayMs = CJ_DELAY_MS) {}

  /** Loads Seller Central's All Listings report. Keeps any CJ SKU you corrected by hand. */
  async importListings(marketplace: Marketplace, text: string) {
    // Printful listings are fulfilled by Printful, not CJ: never touch them.
    const rows = parseAllListingsReport(text).filter(
      (r) => !isPrintfulSku(r.sellerSku) && !isParentSku(r.sellerSku),
    );
    let created = 0;
    for (const r of rows) {
      const where = { marketplace_sellerSku: { marketplace, sellerSku: r.sellerSku } };
      const existing = await db.amazonListing.findUnique({ where });
      const data = {
        asin: r.asin,
        title: r.title,
        amazonStatus: r.status,
        price: r.price,
        quantity: r.quantity,
        state: AmazonListingState.LIVE,
      };
      if (existing)
        await db.amazonListing.update({
          where,
          // Drop a CJ SKU guessed from a hand-made seller SKU (e.g. "CJ-O121"); keep real ones.
          data: isCjSku(existing.cjSku) ? data : { ...data, cjSku: null },
        });
      else {
        await db.amazonListing.create({
          data: {
            ...data,
            marketplace,
            sellerSku: r.sellerSku,
            cjSku: cjSkuFromSellerSku(r.sellerSku),
          },
        });
        created++;
      }
    }
    return { imported: rows.length, created, updated: rows.length - created };
  }

  /** Checks CJ stock and cost for live listings and records what Amazon should show. */
  async checkListings(cj: CJConnector, s: AmazonSettings, onlyId?: string) {
    const listings = await db.amazonListing.findMany({
      where: {
        marketplace: s.marketplace,
        state: AmazonListingState.LIVE,
        ...(onlyId ? { id: onlyId } : {}),
      },
    });
    let checked = 0;
    let failed = 0;
    for (const l of listings) {
      try {
        let stock: number | null = null;
        let cost: number | null = null;
        if (l.cjSku) {
          if (checked > 0) await sleep(this.delayMs);
          const totals = await cj.stockBySku(l.cjSku);
          await sleep(this.delayMs);
          const variant = await cj.variantBySku(l.cjSku);
          cost = variant?.cost ?? null;
          stock = Object.keys(totals).length || variant ? (totals[s.stockCountry] ?? 0) : null;
        }
        const plan = planListing({ price: n(l.price), cjSku: l.cjSku }, { stock, cost }, s);
        await db.amazonListing.update({
          where: { id: l.id },
          data: {
            cjStock: stock,
            cjCost: cost,
            minPrice: plan.minPrice,
            targetQuantity: plan.targetQuantity,
            alerts: plan.alerts,
            lastCheckedAt: new Date(),
          },
        });
        checked++;
      } catch {
        failed++;
      }
    }
    return { checked, failed };
  }

  /**
   * Drafts new listings from CJ SKUs that have stock in the marketplace's warehouse country.
   * They wait as PROPOSED until you approve them.
   */
  async propose(cj: CJConnector, s: AmazonSettings, cjSkus: string[]) {
    const results: Array<{ cjSku: string; ok: boolean; reason?: string; id?: string }> = [];
    for (const [i, raw] of cjSkus.entries()) {
      const cjSku = raw.trim().toUpperCase();
      if (!cjSku) continue;
      if (i > 0) await sleep(this.delayMs);
      try {
        const variant = await cj.variantBySku(cjSku);
        if (!variant) {
          results.push({ cjSku, ok: false, reason: "CJ_SKU_NOT_FOUND" });
          continue;
        }
        // Stock in the marketplace's own warehouse only (US for Amazon US): items that would
        // ship from China, or have only a few units, are not drafted.
        let stock: number;
        if (variant.stock) {
          stock = variant.stock[s.stockCountry] ?? 0;
        } else {
          await sleep(this.delayMs);
          stock = (await cj.stockBySku(cjSku))[s.stockCountry] ?? 0;
        }
        if (stock <= s.stockBuffer || stock < (s.minNewListingStock ?? 5)) {
          results.push({ cjSku, ok: false, reason: "NOT_ENOUGH_STOCK" });
          continue;
        }
        await sleep(this.delayMs);
        const product = variant.pid ? await cj.productByPid(variant.pid) : null;
        const plan = planListing({ price: null, cjSku }, { stock, cost: variant.cost }, s);
        const title = cleanTitle(
          product?.title
            ? `${product.title}${variant.name ? `, ${variant.name}` : ""}`
            : variant.name,
        );
        const images = product?.images.length
          ? product.images
          : variant.image
            ? [variant.image]
            : [];
        const sellerSku = `LC-${cjSku}`;
        const data = {
          title,
          state: AmazonListingState.PROPOSED,
          cjSku,
          bullets: bulletsFromDescription(product?.description),
          description:
            product?.description
              ?.replace(/<[^>]+>/g, " ")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 2000) ?? null,
          imageUrls: images,
          cjCost: variant.cost,
          cjStock: stock,
          minPrice: plan.minPrice,
          price: plan.newPrice,
          targetQuantity: plan.targetQuantity,
          alerts: plan.alerts,
          lastCheckedAt: new Date(),
        };
        const existing = await db.amazonListing.findUnique({
          where: { marketplace_sellerSku: { marketplace: s.marketplace, sellerSku } },
        });
        if (existing && existing.state === AmazonListingState.LIVE) {
          results.push({ cjSku, ok: false, reason: "ALREADY_LISTED" });
          continue;
        }
        const saved = await db.amazonListing.upsert({
          where: { marketplace_sellerSku: { marketplace: s.marketplace, sellerSku } },
          create: { ...data, marketplace: s.marketplace, sellerSku },
          update: data,
        });
        results.push({ cjSku, ok: true, id: saved.id });
      } catch (e) {
        results.push({ cjSku, ok: false, reason: e instanceof Error ? e.message : "unknown" });
      }
    }
    return results;
  }

  /**
   * Drafts one Amazon listing for a whole CJ product: every size/colour CJ stocks in the
   * marketplace's warehouse (at least minNewListingStock units) becomes a child under one parent
   * SKU, with the size chart in the description and a bullet. Products with one stocked option
   * get a normal single listing. Sized products without a size chart get the NO_SIZE_CHART
   * alert, so they wait for you. Help: docs/VARIANTS.md ("Size charts").
   */
  async proposeProduct(
    cj: CJConnector,
    s: AmazonSettings,
    input: { pid: string; productSku: string; productId?: string; sizeChart?: SizeChart | null },
  ): Promise<{ ok: boolean; reason?: string; ids: string[]; alerts: string[] }> {
    const detail = await cj.productWithVariants(input.pid);
    if (!detail) return { ok: false, reason: "CJ_PRODUCT_NOT_FOUND", ids: [], alerts: [] };
    const min = Math.max(s.minNewListingStock ?? 5, s.stockBuffer + 1);
    const stocked = detail.variants.filter((v) => (v.stock[s.stockCountry] ?? 0) >= min);
    if (!stocked.length) return { ok: false, reason: "NOT_ENOUGH_STOCK", ids: [], alerts: [] };
    const layout = stocked.length > 1 ? variationLayout(detail.info.optionNames) : null;
    let chart = input.sizeChart;
    if (chart === undefined && (stocked.length > 1 || detail.info.optionNames.length)) {
      await sleep(this.delayMs);
      chart = await cj.sizeChart(input.pid).catch(() => null);
    }
    const chartText = sizeChartText(chart);
    const sized = layout
      ? layout.theme !== "Color"
      : /size/i.test(detail.info.optionNames.join(" "));
    const baseTitle = cleanTitle(detail.info.title);
    const plainDescription =
      detail.info.description
        ?.replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim() ?? "";
    // The size chart always fits: the product text is shortened to make room for it.
    const room = 2000 - (chartText ? chartText.length + 2 : 0);
    const description =
      [plainDescription.slice(0, Math.max(0, room)).trim(), chartText]
        .filter(Boolean)
        .join("\n\n") || null;
    const bullets = bulletsFromDescription(detail.info.description);
    if (chartText) bullets.splice(4, bullets.length, sizeChartBullet(chartText));
    const groupAlerts: string[] = [];
    if (stocked.length > 1 && !layout) groupAlerts.push("CHECK_VARIATIONS");
    if (sized && !chart) groupAlerts.push("NO_SIZE_CHART");
    const parentSku = stocked.length > 1 ? `LC-P-${input.productSku.toUpperCase()}` : null;
    const ids: string[] = [];
    for (const v of stocked) {
      const stock = v.stock[s.stockCountry] ?? 0;
      const plan = planListing({ price: null, cjSku: v.sku }, { stock, cost: v.cost }, s);
      const label = v.values.join(", ") || v.name;
      const title = cleanTitle(
        label && label !== "Standard" ? `${baseTitle}, ${label}` : baseTitle,
      );
      const images = [v.image, ...detail.info.images].filter(
        (x, i, a): x is string => !!x && a.indexOf(x) === i,
      );
      const sellerSku = `LC-${v.sku.toUpperCase()}`;
      const existing = await db.amazonListing.findUnique({
        where: { marketplace_sellerSku: { marketplace: s.marketplace, sellerSku } },
      });
      if (existing?.state === AmazonListingState.LIVE) continue;
      const data = {
        title,
        state: AmazonListingState.PROPOSED,
        cjSku: v.sku.toUpperCase(),
        productId: input.productId ?? existing?.productId ?? null,
        bullets,
        description,
        imageUrls: images,
        cjCost: v.cost,
        cjStock: stock,
        minPrice: plan.minPrice,
        price: plan.newPrice,
        targetQuantity: plan.targetQuantity,
        alerts: [...new Set([...plan.alerts, ...groupAlerts])],
        lastCheckedAt: new Date(),
        parentSku,
        parentTitle: parentSku ? baseTitle : null,
        variationTheme: parentSku ? (layout?.theme ?? null) : null,
        sizeName: layout && layout.sizeIndex >= 0 ? (v.values[layout.sizeIndex] ?? null) : null,
        colorName: layout && layout.colorIndex >= 0 ? (v.values[layout.colorIndex] ?? null) : null,
      };
      const saved = await db.amazonListing.upsert({
        where: { marketplace_sellerSku: { marketplace: s.marketplace, sellerSku } },
        create: { ...data, marketplace: s.marketplace, sellerSku },
        update: data,
      });
      ids.push(saved.id);
    }
    if (!ids.length) return { ok: false, reason: "ALREADY_LISTED", ids, alerts: groupAlerts };
    return { ok: true, ids, alerts: groupAlerts };
  }

  /**
   * Approve or reject a proposed listing. Sizes/colours of one product (same parent SKU) are
   * approved or rejected together. Live listings cannot be changed this way.
   */
  async setProposalState(id: string, state: "APPROVED" | "REJECTED" | "PROPOSED") {
    const l = await db.amazonListing.findUniqueOrThrow({ where: { id } });
    if (l.state === AmazonListingState.LIVE) throw new Error("LISTING_ALREADY_LIVE");
    if (state === "APPROVED" && !isCjSku(l.cjSku)) throw new Error("CJ_SKU_MISSING");
    if (l.parentSku) {
      await db.amazonListing.updateMany({
        where: {
          marketplace: l.marketplace,
          parentSku: l.parentSku,
          state: { not: AmazonListingState.LIVE },
        },
        data: { state },
      });
      return { ...l, state };
    }
    return db.amazonListing.update({ where: { id }, data: { state } });
  }

  /**
   * Links many listings to CJ at once from "seller SKU, CJ SKU" lines. Only real CJ SKUs
   * are saved; run the CJ check afterwards to confirm each one exists and has stock.
   */
  async linkSkus(marketplace: Marketplace, text: string) {
    const pairs = parseSkuLinks(text);
    let linked = 0;
    const skipped: Array<{ sellerSku: string; reason: string }> = [];
    for (const p of pairs) {
      if (!isCjSku(p.cjSku)) {
        skipped.push({ sellerSku: p.sellerSku, reason: "NOT_A_CJ_SKU" });
        continue;
      }
      const r = await db.amazonListing.updateMany({
        where: { marketplace, sellerSku: p.sellerSku },
        data: { cjSku: p.cjSku, alerts: [], lastCheckedAt: null },
      });
      if (r.count) linked++;
      else skipped.push({ sellerSku: p.sellerSku, reason: "LISTING_NOT_FOUND" });
    }
    return { read: pairs.length, linked, skipped };
  }

  /** Edit a listing: CJ SKU match, or the title, bullets and price of a proposal. */
  async editListing(
    id: string,
    patch: { cjSku?: string | null; title?: string; bullets?: string[]; price?: number | null },
  ) {
    const l = await db.amazonListing.findUniqueOrThrow({ where: { id } });
    const data: Prisma.AmazonListingUpdateInput = {};
    if (patch.cjSku !== undefined)
      data.cjSku = patch.cjSku ? patch.cjSku.trim().toUpperCase() : null;
    if (l.state !== AmazonListingState.LIVE) {
      if (patch.title !== undefined) data.title = cleanTitle(patch.title);
      if (patch.bullets !== undefined) data.bullets = patch.bullets.slice(0, 5);
      if (patch.price !== undefined) {
        const min = n(l.minPrice);
        if (patch.price !== null && min !== null && patch.price < min)
          throw new Error("PRICE_BELOW_MARGIN");
        data.price = patch.price;
      }
    }
    return db.amazonListing.update({ where: { id }, data });
  }

  /** Seller Central price-and-quantity upload for live listings. */
  async priceQuantityFile(marketplace: Marketplace) {
    const rows = await db.amazonListing.findMany({
      where: { marketplace, state: AmazonListingState.LIVE },
      orderBy: { sellerSku: "asc" },
    });
    return priceQuantityFile(
      rows
        .filter((r) => !isPrintfulSku(r.sellerSku))
        .map((r) => {
          const price = n(r.price);
          const min = n(r.minPrice);
          const newPrice =
            min !== null && (price === null || price < min) ? priceEnding99(min) : null;
          // No CJ link means nobody can fulfil it: stop it selling even before the first check.
          const target = r.cjSku ? r.targetQuantity : 0;
          const quantity = target !== null && target !== r.quantity ? target : null;
          return { sellerSku: r.sellerSku, newPrice, quantity };
        }),
    );
  }

  /** Approved new listings, ready for Amazon's category upload template. */
  async newListingsFile(marketplace: Marketplace) {
    const rows = await db.amazonListing.findMany({
      where: { marketplace, state: AmazonListingState.APPROVED },
      orderBy: { createdAt: "asc" },
    });
    return newListingsFile(
      // Never send a listing to Amazon that Chambelli can't order from CJ.
      rows
        .filter((r) => isCjSku(r.cjSku))
        .map((r) => ({
          sellerSku: r.sellerSku,
          title: r.title,
          price: n(r.price),
          quantity: r.targetQuantity,
          bullets: r.bullets,
          description: r.description,
          imageUrls: r.imageUrls,
          parentSku: r.parentSku,
          parentTitle: r.parentTitle,
          variationTheme: r.variationTheme,
          sizeName: r.sizeName,
          colorName: r.colorName,
        })),
    );
  }

  /** Loads Seller Central's Unshipped Orders report. Orders already sent to CJ are left alone. */
  async importOrders(marketplace: Marketplace, text: string) {
    const orders = parseUnshippedOrdersReport(text);
    let created = 0;
    for (const o of orders) {
      const existing = await db.amazonOrder.findUnique({
        where: { amazonOrderId: o.amazonOrderId },
      });
      const data = { ...o, items: o.items as unknown as Prisma.InputJsonValue, marketplace };
      if (!existing) {
        await db.amazonOrder.create({ data });
        created++;
      } else if (
        existing.status === AmazonOrderStatus.NEW ||
        existing.status === AmazonOrderStatus.CJ_FAILED
      ) {
        await db.amazonOrder.update({ where: { id: existing.id }, data });
      }
    }
    return { imported: orders.length, created };
  }

  /**
   * Places (or re-places) the CJ order for an Amazon order. A re-order of an order already
   * sent to CJ needs force=true, so a double click never buys twice.
   */
  async orderFromCj(cj: CJConnector, s: AmazonSettings, orderId: string, force = false) {
    const o = await db.amazonOrder.findUniqueOrThrow({ where: { id: orderId } });
    if (o.marketplace !== s.marketplace) throw new Error("WRONG_MARKETPLACE");
    if (o.status === AmazonOrderStatus.CANCELLED || o.status === AmazonOrderStatus.SHIPPED)
      throw new Error("ORDER_CLOSED");
    if (o.status === AmazonOrderStatus.SENT_TO_CJ && !force) throw new Error("ALREADY_SENT_TO_CJ");
    const items = o.items as unknown as OrderItem[];
    // Use the CJ SKU you corrected on the listing, when there is one.
    const listings = await db.amazonListing.findMany({
      where: { marketplace: o.marketplace, sellerSku: { in: items.map((i) => i.sellerSku) } },
    });
    const fixed = items.map((i) => ({
      ...i,
      cjSku: listings.find((l) => l.sellerSku === i.sellerSku)?.cjSku ?? i.cjSku,
    }));
    const attempt = o.cjAttempts;
    let payload;
    try {
      payload = cjOrderPayload({ ...o, items: fixed, attempt }, s);
    } catch (e) {
      const message = e instanceof Error ? e.message : "unknown";
      await db.amazonOrder.update({
        where: { id: o.id },
        data: { status: AmazonOrderStatus.CJ_FAILED, cjError: message },
      });
      throw e;
    }
    try {
      const out = await cj.createOrder(payload);
      return db.amazonOrder.update({
        where: { id: o.id },
        data: {
          status: AmazonOrderStatus.SENT_TO_CJ,
          cjAttempts: attempt + 1,
          cjOrderId: out.orderId,
          cjOrderStatus: out.orderStatus,
          cjAmountUsd: out.amountUsd,
          cjError: null,
        },
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : "unknown";
      await db.amazonOrder.update({
        where: { id: o.id },
        data: {
          status: AmazonOrderStatus.CJ_FAILED,
          cjAttempts: attempt + 1,
          cjError: message.slice(0, 500),
        },
      });
      throw new Error("CJ_ORDER_FAILED");
    }
  }

  /** Mark an order shipped (with tracking) or cancelled. */
  async setOrderStatus(id: string, status: "SHIPPED" | "CANCELLED" | "NEW", tracking?: string) {
    return db.amazonOrder.update({
      where: { id },
      data: { status, ...(tracking !== undefined ? { tracking: tracking.trim() || null } : {}) },
    });
  }

  /**
   * Pulls recent orders from SP-API. New unshipped orders are added (address from the
   * Unshipped Orders report fills in later, see orderFromApi); orders Amazon cancelled are
   * marked CANCELLED unless they were already sent to CJ. Nothing is sent to Amazon.
   */
  async syncOrdersFromApi(api: SpApiClient, marketplace: Marketplace, sinceDays = 7) {
    const createdAfter = new Date(Date.now() - sinceDays * 86_400_000).toISOString();
    const orders = await api.getOrders({
      marketplaceIds: [MARKETPLACE_IDS[marketplace]],
      createdAfter,
    });
    let created = 0;
    let cancelled = 0;
    for (const o of orders) {
      const status = statusFromApi(o.OrderStatus);
      if (!status) continue;
      const existing = await db.amazonOrder.findUnique({
        where: { amazonOrderId: o.AmazonOrderId },
      });
      if (existing) {
        if (
          status === "CANCELLED" &&
          (existing.status === AmazonOrderStatus.NEW ||
            existing.status === AmazonOrderStatus.CJ_FAILED)
        ) {
          await db.amazonOrder.update({
            where: { id: existing.id },
            data: { status: AmazonOrderStatus.CANCELLED },
          });
          cancelled++;
        }
        continue;
      }
      if (status !== "NEW") continue;
      const items = itemsFromApi(await api.getOrderItems(o.AmazonOrderId));
      if (!items.length) continue;
      const data = orderFromApi(o, items, marketplace);
      await db.amazonOrder.create({
        data: { ...data, items: data.items as unknown as Prisma.InputJsonValue },
      });
      created++;
    }
    return { read: orders.length, created, cancelled };
  }

  /**
   * Sends the price and quantity changes from the last CJ check straight to Amazon
   * (the same changes the price-quantity upload file holds). Listings that fail are reported
   * and left for the next run.
   */
  async pushPriceQuantity(
    api: SpApiClient,
    marketplace: Marketplace,
    currency: string,
    productType = "PRODUCT",
  ) {
    const rows = await db.amazonListing.findMany({
      where: { marketplace, state: AmazonListingState.LIVE },
    });
    let sent = 0;
    const failed: Array<{ sellerSku: string; error: string }> = [];
    for (const r of rows) {
      if (isPrintfulSku(r.sellerSku)) continue;
      const price = n(r.price);
      const min = n(r.minPrice);
      const newPrice = min !== null && (price === null || price < min) ? priceEnding99(min) : null;
      const target = r.cjSku ? r.targetQuantity : 0;
      const quantity = target !== null && target !== r.quantity ? target : null;
      if (newPrice === null && quantity === null) continue;
      try {
        await api.patchPriceQuantity({
          sellerSku: r.sellerSku,
          marketplace,
          productType,
          price: newPrice,
          currency,
          quantity,
        });
        await db.amazonListing.update({
          where: { id: r.id },
          data: {
            ...(newPrice !== null ? { price: newPrice } : {}),
            ...(quantity !== null ? { quantity } : {}),
          },
        });
        sent++;
      } catch (e) {
        failed.push({
          sellerSku: r.sellerSku,
          error: (e instanceof Error ? e.message : "unknown").slice(0, 200),
        });
      }
    }
    return { sent, failed };
  }

  /** Counts per marketplace for the dashboard header. */
  async overview() {
    const [listings, orders] = await Promise.all([
      db.amazonListing.groupBy({ by: ["marketplace", "state"], _count: true }),
      db.amazonOrder.groupBy({ by: ["marketplace", "status"], _count: true }),
    ]);
    const alerts = await db.amazonListing.groupBy({
      by: ["marketplace"],
      where: { state: AmazonListingState.LIVE, NOT: { alerts: { isEmpty: true } } },
      _count: true,
    });
    return { listings, orders, alerts };
  }
}
