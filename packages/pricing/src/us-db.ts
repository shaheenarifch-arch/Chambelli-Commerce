import { db, Prisma } from "@chambelli/database";
import { usPrice } from "./us.js";

/** US launch offer, database side (kept apart from us.ts so the price math is tested without a
 * database). Help: docs/US-LAUNCH-PRICES.md */

/**
 * Puts every US option on the price the current share sets (5% now, 30% after Mar 8, 2027).
 * Options on a store sale (crossed-out price) are left to the sale. Runs hourly with the sale
 * check, so the offer starts on the first run after deploy and ends by itself. Returns options
 * changed.
 */
export async function applyUsShare(now: Date = new Date()): Promise<number> {
  const variants = await db.productVariant.findMany({
    where: { currency: "USD", warehouse: "US", compareAtPrice: null },
    select: { id: true, cost: true, shippingCost: true, price: true },
  });
  let changed = 0;
  for (const v of variants) {
    const cost = Number(v.cost);
    if (!(cost > 0)) continue;
    const price = usPrice(cost, Number(v.shippingCost), now);
    if (Math.abs(price - Number(v.price)) < 0.005) continue;
    await db.productVariant.update({
      where: { id: v.id },
      data: { price: new Prisma.Decimal(price) },
    });
    changed++;
  }
  return changed;
}
