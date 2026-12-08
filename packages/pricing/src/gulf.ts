/**
 * Gulf chapters (Dec 2026): Saudi Arabia (SAR, chambelli.com/sa) and the UAE (AED,
 * chambelli.com/ae), stocked from Zambeel (https://www.myzambeel.com), not CJ: CJ holds almost
 * no stock in either country. Zambeel prices are already in SAR/AED and it delivers in 1 to 3
 * days, with cash on delivery. One row per country, so the sync, approval, catalog, product page,
 * checkout and the Zambeel order file all read the same table.
 * Pure (no database), so it is unit tested. Help: docs/SA-AE.md
 */
import { computePrice } from "./math.js";

export type GulfMarket = "SA" | "AE";

export interface GulfChapter {
  /** Chambelli market code on websites and the variant SKU suffix ("ZB-<id>-SA"). */
  market: GulfMarket;
  /** Zambeel's country option on its catalog ("Country where you want to sell?"). */
  zambeelCountry: "KSA" | "UAE";
  /** Zambeel catalog collection holding this country's products. */
  collection: string;
  /** The country orders are delivered to (checkout accepts only this). */
  shipTo: GulfMarket;
  /** Country name in Zambeel's order file (delivery_country column). */
  zambeelCountryName: string;
  /** Phone country code; Zambeel wants numbers like 971501234567 / 966501234567. */
  dialCode: string;
  currency: "SAR" | "AED";
  /** Product tag set by the Zambeel sync ("sa"); site linking only offers tagged products. */
  tag: string;
  /** chambelli.com path and product-page path (/sa/p/{slug}). */
  path: string;
  name: string;
  /** Product page language/locale. */
  lang: string;
  /** Prefix of this chapter's server settings (SA_SHIPPING_ESTIMATE_SAR, SA_TAX_PERCENT, ...). */
  env: string;
  /** Zambeel's delivery cost per order when *_SHIPPING_ESTIMATE_* is not set (its catalog, Dec 2026). */
  defaultShipping: number;
  /** Cheapest shelf price worth showing when *_MIN_PRICE_* is not set. */
  defaultMinPrice: number;
  /** Usual delivery time in days, shown on the product page (Zambeel: 1-3 days). */
  deliveryDays: [number, number];
}

export const GULF_CHAPTERS: Record<GulfMarket, GulfChapter> = {
  SA: {
    market: "SA",
    zambeelCountry: "KSA",
    collection: "all-ksa-products",
    shipTo: "SA",
    zambeelCountryName: "Saudi Arabia",
    dialCode: "966",
    currency: "SAR",
    tag: "sa",
    path: "sa",
    name: "Saudi Arabia",
    lang: "en-SA",
    env: "SA",
    defaultShipping: 26,
    defaultMinPrice: 29,
    deliveryDays: [1, 3],
  },
  AE: {
    market: "AE",
    zambeelCountry: "UAE",
    collection: "all-uae-products",
    shipTo: "AE",
    zambeelCountryName: "United Arab Emirates",
    dialCode: "971",
    currency: "AED",
    tag: "ae",
    path: "ae",
    name: "UAE",
    lang: "en-AE",
    env: "AE",
    defaultShipping: 20,
    defaultMinPrice: 29,
    deliveryDays: [1, 3],
  },
};

export const GULF_LIST: GulfChapter[] = Object.values(GULF_CHAPTERS);
/** Currencies of the Gulf chapters, for "has stock in a non-US market" checks. */
export const GULF_CURRENCIES: string[] = GULF_LIST.map((c) => c.currency);

/** The Gulf chapter for a website market ("SA", "AE"), or null for every other market. */
export function gulfFor(market: string | null | undefined): GulfChapter | null {
  return (GULF_CHAPTERS as Record<string, GulfChapter | undefined>)[market ?? ""] ?? null;
}

export interface GulfSettings {
  /** Zambeel's delivery cost per order, built into every price. */
  shipping: number;
  /** Higher than CJ markets by default: cash-on-delivery refusals still cost the delivery. */
  minMarginPercent: number;
  /** VAT added on top; 0 until you are registered (UAE 5%, Saudi Arabia 15%). */
  taxPercent: number;
  minPrice: number;
}

type Env = Record<string, string | undefined>;

/** Default minimum margin for the Gulf chapters (see GulfSettings.minMarginPercent). */
export const GULF_DEFAULT_MARGIN = 40;

/**
 * A Gulf chapter's pricing settings from the server env. Every setting has a default, so the
 * chapter works as soon as its sync is switched on. Names: SA_SHIPPING_ESTIMATE_SAR,
 * SA_MIN_MARGIN_PERCENT (40), SA_TAX_PERCENT (0), SA_MIN_PRICE_SAR; the same with AE_/AED.
 */
export function gulfSettings(c: GulfChapter, env: Env): GulfSettings {
  const num = (name: string, fallback: number, ok: (n: number) => boolean) => {
    const raw = env[name];
    const n = Number(raw);
    return raw !== undefined && raw !== "" && Number.isFinite(n) && ok(n) ? n : fallback;
  };
  return {
    shipping: num(`${c.env}_SHIPPING_ESTIMATE_${c.currency}`, c.defaultShipping, (n) => n >= 0),
    minMarginPercent: num(
      `${c.env}_MIN_MARGIN_PERCENT`,
      GULF_DEFAULT_MARGIN,
      (n) => n > 0 && n < 90,
    ),
    taxPercent: num(`${c.env}_TAX_PERCENT`, 0, (n) => n >= 0 && n <= 30),
    minPrice: num(`${c.env}_MIN_PRICE_${c.currency}`, c.defaultMinPrice, (n) => n >= 0),
  };
}

/**
 * Selling price in SAR/AED for a Zambeel price (already in SAR/AED): Zambeel price + delivery,
 * priced for the margin, VAT on top when set, then a shelf price ending in 9 (AED 77.40 → AED 79).
 * Example (UAE, AED 15 towel, AED 20 delivery, 40%): 35 ÷ 0.60 = 58.34 → AED 59.
 */
export function gulfPrice(
  zambeelPrice: number,
  s: GulfSettings,
): { cost: number; shipping: number; price: number; vat: number } | null {
  if (!(zambeelPrice > 0) || !Number.isFinite(zambeelPrice)) return null;
  const cost = Math.round(zambeelPrice * 100) / 100;
  const net = computePrice(cost, s.shipping, 0, s.minMarginPercent);
  const price = gulfShelfPrice(net * (1 + s.taxPercent / 100));
  return {
    cost,
    shipping: s.shipping,
    price,
    vat: Math.round((price - price / (1 + s.taxPercent / 100)) * 100) / 100,
  };
}

/** Gulf shelf price: whole number ending in 9, never below the price (58.34 → 59, 59 → 59, 60 → 69). */
export function gulfShelfPrice(price: number): number {
  if (!(price > 0)) return price;
  const whole = Math.ceil(price - 1e-9);
  return whole % 10 === 9 ? whole : whole + ((9 - (whole % 10) + 10) % 10);
}

/**
 * Mobile number for the order and Zambeel's order file: digits with the country code
 * (971501234567 / 966501234567). Accepts "+971 50 123 4567", "050 123 4567", "0501234567",
 * "00971501234567". Returns null unless it is a mobile number of that country (UAE 5x, Saudi 5x).
 */
export function normalizeGulfPhone(c: GulfChapter, value: string): string | null {
  let d = String(value ?? "").replace(/[\s\-().+]/g, "");
  if (!/^\d+$/.test(d)) return null;
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith(c.dialCode)) d = d.slice(c.dialCode.length);
  if (d.startsWith("0")) d = d.slice(1);
  return /^5\d{8}$/.test(d) ? `${c.dialCode}${d}` : null;
}
