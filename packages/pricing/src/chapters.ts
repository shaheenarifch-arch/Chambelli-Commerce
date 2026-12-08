/**
 * Warehouse chapters added Dec 2026: Mexico (MXN) and Australia (AUD).
 * Each sells CJ products held in that country's own warehouse, priced in its currency with local
 * delivery built in, exactly like the Germany chapter (docs/DE.md). One row per country, so the
 * sync, approval, catalog, product page and checkout all read the same table.
 * Pure (no database), so it is unit tested. Help: docs/MX-AU.md
 */
import { ukPrice } from "./uk.js";

export type ChapterMarket = "MX" | "AU";

export interface WarehouseChapter {
  /** Chambelli market code on websites and the variant SKU suffix ("<sku>-MX"). */
  market: ChapterMarket;
  /** CJ warehouse country. */
  country: ChapterMarket;
  currency: "MXN" | "AUD";
  /** Product tag set by the chapter sync ("mx"); site linking only offers tagged products. */
  tag: string;
  /** chambelli.com path and product-page path (/mx/p/{slug}). */
  path: string;
  name: string;
  /** Product page language/locale. */
  lang: string;
  /** Prefix of this chapter's server settings (MX_SHIPPING_ESTIMATE_MXN, MX_TAX_PERCENT, ...). */
  env: string;
  /** Cheapest shelf price worth showing when *_MIN_PRICE_* is not set (cheaper CJ items are mostly bulk parts). */
  defaultMinPrice: number;
}

export const WAREHOUSE_CHAPTERS: Record<ChapterMarket, WarehouseChapter> = {
  MX: {
    market: "MX",
    country: "MX",
    currency: "MXN",
    tag: "mx",
    path: "mx",
    name: "Mexico",
    lang: "es-MX",
    env: "MX",
    defaultMinPrice: 199,
  },
  AU: {
    market: "AU",
    country: "AU",
    currency: "AUD",
    tag: "au",
    path: "au",
    name: "Australia",
    lang: "en-AU",
    env: "AU",
    defaultMinPrice: 15,
  },
};

export const CHAPTER_LIST: WarehouseChapter[] = Object.values(WAREHOUSE_CHAPTERS);
/** Currencies of the chapters, for "has stock in a non-US market" checks. */
export const CHAPTER_CURRENCIES: string[] = CHAPTER_LIST.map((c) => c.currency);

/** The chapter for a website market ("MX", "AU"), or null for US/UK/DE/CA. */
export function chapterFor(market: string | null | undefined): WarehouseChapter | null {
  return (WAREHOUSE_CHAPTERS as Record<string, WarehouseChapter | undefined>)[market ?? ""] ?? null;
}

export interface ChapterSettings {
  /** CJ's USD cost × this = cost in the chapter currency. */
  rate: number;
  /** Average CJ delivery cost inside the country, built into every price. */
  shipping: number;
  minMarginPercent: number;
  /** GST/IVA added on top; 0 until you are registered (your decision, see docs/MX-AU.md). */
  taxPercent: number;
  minPrice: number;
}

type Env = Record<string, string | undefined>;

/**
 * A chapter's pricing settings from the server env, or null when the rate or delivery estimate
 * is missing (the chapter then skips its sync and approval refuses with a clear message).
 * Names: USD_TO_MXN_RATE, MX_SHIPPING_ESTIMATE_MXN, MX_MIN_MARGIN_PERCENT (30), MX_TAX_PERCENT (0),
 * MX_MIN_PRICE_MXN; the same with AUD / AU_ for Australia.
 */
export function chapterSettings(c: WarehouseChapter, env: Env): ChapterSettings | null {
  const rate = Number(env[`USD_TO_${c.currency}_RATE`]);
  const shipRaw = env[`${c.env}_SHIPPING_ESTIMATE_${c.currency}`];
  const shipping = Number(shipRaw);
  if (!(rate > 0) || shipRaw === undefined || shipRaw === "" || !(shipping >= 0)) return null;
  const margin = Number(env[`${c.env}_MIN_MARGIN_PERCENT`] ?? 30);
  const tax = Number(env[`${c.env}_TAX_PERCENT`] ?? 0);
  const minRaw = env[`${c.env}_MIN_PRICE_${c.currency}`];
  return {
    rate,
    shipping,
    minMarginPercent: margin > 0 && margin < 90 ? margin : 30,
    taxPercent: tax >= 0 ? tax : 0,
    minPrice:
      minRaw !== undefined && minRaw !== "" && Number(minRaw) >= 0
        ? Number(minRaw)
        : c.defaultMinPrice,
  };
}

/**
 * Selling price in the chapter currency for a CJ cost in USD: cost × rate + local delivery,
 * priced for the margin, then GST/IVA on top when set. Same rule as the UK and Germany chapters.
 * Example (MX, rate 18, delivery MX$100, 30%): $10 → MX$180 + MX$100 = MX$280 ÷ 0.70 = MX$400.
 */
export function chapterPrice(
  costUsd: number,
  s: ChapterSettings,
): { cost: number; shipping: number; price: number; vat: number } | null {
  return ukPrice(costUsd, s.shipping, s.rate, s.minMarginPercent, s.taxPercent);
}

/**
 * Postcode check for a chapter's checkout: Mexico código postal is 5 digits, Australian postcode
 * 4 digits. Returns the cleaned postcode, or null when it is not a valid shape.
 */
export function normalizeChapterPostcode(c: WarehouseChapter, value: string): string | null {
  const v = String(value ?? "").replace(/\s+/g, "");
  if (c.market === "MX") return /^\d{5}$/.test(v) && v !== "00000" ? v : null;
  return /^\d{4}$/.test(v) && v !== "0000" ? v : null;
}
