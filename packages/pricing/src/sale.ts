import { computePrice, ending99 } from "./math.js";
import { usMarginPercent } from "./us.js";

/**
 * Store sale (Shaheen, Dec 2026: Christmas sale). Picked products sell at a lower share
 * (Sale.marginPercent, 15) instead of the regular 30%, with the regular price shown crossed out
 * (compareAtPrice). Only US prices (USD, CJ US warehouse) change: shopdress.us and
 * chambelli.com/us. Amazon is never touched.
 *
 * Prices are always worked out from each option's CJ cost and shipping, so applying the sale twice
 * gives the same result, a CJ cost change keeps the sale at 15%, and ending it puts back exactly
 * the price the daily sync would set. Help: docs/CHRISTMAS-SALE.md
 */

/** Regular US site share after the launch offer. While the 5% offer runs (us.ts) the regular
 * price is the 5% one, so a 15% sale price is never lower and the offer price wins. */
export const REGULAR_MARGIN_PERCENT = 30;

/**
 * Regular and sale price for one option. Null when the sale price wouldn't be lower (then the
 * option just keeps its regular price).
 */
export function salePrices(
  cost: number,
  shipping: number,
  saleMarginPercent: number,
  regularMarginPercent = usMarginPercent(),
): { regular: number; sale: number } | null {
  if (!(cost > 0)) return null;
  const regular = ending99(computePrice(cost, shipping, 0, regularMarginPercent));
  const sale = ending99(computePrice(cost, shipping, 0, saleMarginPercent));
  return sale < regular ? { regular, sale } : null;
}

/** Regular price for one option (what the sale puts back when it ends). */
export const regularPrice = (cost: number, shipping: number, now: Date = new Date()) =>
  ending99(computePrice(cost, shipping, 0, usMarginPercent(now)));

// ---------------------------------------------------------------- picking gifts

export interface GiftCandidate {
  id: string;
  title: string;
  /** chambelli.com department slug (config/departments.json). */
  department: string;
  score: number;
}

/** Gift groups, in the order they are filled. A title word decides first, then the department. */
export const GIFT_GROUPS: Array<{ group: string; words: RegExp; departments: string[] }> = [
  {
    group: "jewelry",
    words: /\b(jewel(le)?ry|necklace|bracelet|earrings?|pendant|rings?|watch(es)?|anklet)\b/i,
    departments: ["jewelry-eyewear"],
  },
  {
    group: "winter",
    words:
      /\b(sweaters?|hoodies?|coats?|jackets?|scarf|scarves|beanies?|gloves|mittens|cardigans?|fleece|thermal|boots|pajamas?|puffer|parka|knit)\b/i,
    departments: [],
  },
  {
    group: "kids",
    words: /\b(kids?|baby|babies|toddlers?|girls?|boys?|children|child|infant|newborn|toys?)\b/i,
    departments: [],
  },
  {
    group: "beauty",
    words: /\b(perfume|fragrance|makeup|lipstick|skincare|serum|nail|hair\s?dryer|curling)\b/i,
    departments: ["hair-beauty"],
  },
  {
    group: "home",
    words: /\b(candles?|blankets?|throws?|mugs?|ornaments?|decor|vase|pillows?|lamps?)\b/i,
    departments: ["home", "bed-bath", "flowers-decor", "islamic-art"],
  },
];

/** Which gift group a product belongs to, or null when it isn't an obvious gift. */
export function giftGroup(c: Pick<GiftCandidate, "title" | "department">): string | null {
  for (const g of GIFT_GROUPS) if (g.words.test(c.title)) return g.group;
  for (const g of GIFT_GROUPS) if (g.departments.includes(c.department)) return g.group;
  return null;
}

/**
 * Picks up to `limit` gifts: the best-scoring products of each gift group in turn (an even spread),
 * then the best of the rest of the gift groups if a group runs short. Pure, for tests.
 */
export function pickGifts(
  candidates: GiftCandidate[],
  limit = 50,
): Array<{ id: string; group: string }> {
  const groups = new Map<string, GiftCandidate[]>();
  for (const c of [...candidates].sort((a, b) => b.score - a.score)) {
    const g = giftGroup(c);
    if (!g) continue;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(c);
  }
  const picked: Array<{ id: string; group: string }> = [];
  const seen = new Set<string>();
  // Round-robin across groups so every kind of gift is on sale.
  for (let round = 0; picked.length < limit; round++) {
    let added = false;
    for (const { group } of GIFT_GROUPS) {
      const c = groups.get(group)?.[round];
      if (!c || seen.has(c.id)) continue;
      seen.add(c.id);
      picked.push({ id: c.id, group });
      added = true;
      if (picked.length >= limit) break;
    }
    if (!added) break;
  }
  return picked;
}
