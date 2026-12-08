import { db, Prisma } from "@chambelli/database";
import { regularPrice, salePrices } from "./sale.js";

/**
 * Store sale, database side: start, keep on and end the live sale's prices (US options only).
 * Kept apart from sale.ts so the price math can be tested without a database.
 * Help: docs/CHRISTMAS-SALE.md
 */

// ---------------------------------------------------------------- applying and ending

const US_VARIANT = { currency: "USD", warehouse: "US", active: true } as const;
const same = (a: number, b: number | null) => b !== null && Math.abs(a - b) < 0.005;

/** The sale that is running now (pressed Start, not yet ended), if any. */
export async function liveSale(now = new Date()) {
  return db.sale.findFirst({
    where: {
      live: true,
      endedAt: null,
      endsAt: { gt: now },
      OR: [{ startsAt: null }, { startsAt: { lte: now } }],
    },
    orderBy: { createdAt: "desc" },
  });
}

/** Puts every US option of these products back to its regular price. Returns options changed. */
async function restore(productIds: string[]): Promise<number> {
  if (!productIds.length) return 0;
  const variants = await db.productVariant.findMany({
    where: { productId: { in: productIds }, currency: "USD", warehouse: "US" },
  });
  let changed = 0;
  for (const v of variants) {
    const cost = Number(v.cost);
    // Only options the sale marked (crossed-out price) are put back.
    if (v.compareAtPrice === null || !(cost > 0)) continue;
    await db.productVariant.update({
      where: { id: v.id },
      data: {
        price: new Prisma.Decimal(regularPrice(cost, Number(v.shippingCost))),
        compareAtPrice: null,
      },
    });
    changed++;
  }
  return changed;
}

/**
 * Applies the live sale to its products (or only to `onlyProductIds`, e.g. right after the daily
 * CJ sync rewrote one product's prices). Unticked products are put back. Returns options changed.
 */
export async function applySale(onlyProductIds?: string[]): Promise<number> {
  const sale = await liveSale();
  if (!sale) return 0;
  const items = await db.saleItem.findMany({
    where: {
      saleId: sale.id,
      ...(onlyProductIds ? { productId: { in: onlyProductIds } } : {}),
    },
    select: { productId: true, included: true },
  });
  const margin = Number(sale.marginPercent);
  let changed = await restore(items.filter((i) => !i.included).map((i) => i.productId));
  const onSale = items.filter((i) => i.included).map((i) => i.productId);
  if (!onSale.length) return changed;
  const variants = await db.productVariant.findMany({
    where: { productId: { in: onSale }, ...US_VARIANT },
  });
  for (const v of variants) {
    const p = salePrices(Number(v.cost), Number(v.shippingCost), margin);
    if (!p) {
      // Sale price not lower than the regular one (e.g. during the US 5% launch offer, us.ts):
      // drop the crossed-out price and sell at the regular price.
      if (v.compareAtPrice !== null && Number(v.cost) > 0) {
        await db.productVariant.update({
          where: { id: v.id },
          data: {
            price: new Prisma.Decimal(regularPrice(Number(v.cost), Number(v.shippingCost))),
            compareAtPrice: null,
          },
        });
        changed++;
      }
      continue;
    }
    const cmp = v.compareAtPrice === null ? null : Number(v.compareAtPrice);
    if (same(p.sale, Number(v.price)) && same(p.regular, cmp)) continue;
    await db.productVariant.update({
      where: { id: v.id },
      data: { price: new Prisma.Decimal(p.sale), compareAtPrice: new Prisma.Decimal(p.regular) },
    });
    changed++;
  }
  return changed;
}

/**
 * Ends every sale whose end time has passed (or that was ended on the hub): puts every price back
 * and marks the sale ended. Returns options put back.
 */
export async function endDueSales(now = new Date()): Promise<number> {
  const due = await db.sale.findMany({
    where: { live: true, endedAt: null, endsAt: { lte: now } },
    include: { items: { select: { productId: true } } },
  });
  let changed = 0;
  for (const s of due) {
    changed += await restore(s.items.map((i) => i.productId));
    await db.sale.update({ where: { id: s.id }, data: { endedAt: now } });
  }
  return changed;
}

/** The hourly sale check: end what is due, then (re)apply the live sale. */
export async function runSales(): Promise<{ applied: number; restored: number }> {
  const restored = await endDueSales();
  const applied = await applySale();
  return { applied, restored };
}
