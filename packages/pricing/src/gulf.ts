/**
 * Zambeel chapters (Dec 2026): Saudi Arabia (SAR, chambelli.com/sa), the UAE (AED,
 * chambelli.com/ae) and Pakistan (PKR, chambelli.com/pk), stocked from Zambeel
 * (https://www.myzambeel.com), not CJ: CJ holds almost no stock in any of them. Zambeel prices are
 * already in the local currency and it delivers in 1 to 4 days, with cash on delivery. One row per
 * country, so the sync, approval, catalog, product page, checkout and the Zambeel order file all
 * read the same table. ("Gulf" in the names predates Pakistan; it means "a Zambeel chapter".)
 * Pure (no database), so it is unit tested. Help: docs/SA-AE.md, docs/PK.md
 */
import { computePrice } from "./math.js";

export type GulfMarket = "SA" | "AE" | "PK";

export interface GulfChapter {
  /** Chambelli market code on websites and the variant SKU suffix ("ZB-<id>-SA"). */
  market: GulfMarket;
  /** Zambeel's country option on its catalog ("Country where you want to sell?"). */
  zambeelCountry: "KSA" | "UAE" | "PAK";
  /** Zambeel catalog collection holding this country's products. */
  collection: string;
  /** The country orders are delivered to (checkout accepts only this). */
  shipTo: GulfMarket;
  /** Country name in Zambeel's order file (delivery_country column). */
  zambeelCountryName: string;
  /** Phone country code; Zambeel wants numbers like 971501234567 / 966501234567 / 923001234567. */
  dialCode: string;
  /** A mobile number without the country code or leading 0 (UAE/Saudi 5xxxxxxxx, Pakistan 3xxxxxxxxx). */
  mobile: RegExp;
  currency: "SAR" | "AED" | "PKR";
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
  /** Usual delivery time in days, shown on the product page (Zambeel: 1-3 days; Pakistan 2-4). */
  deliveryDays: [number, number];
  /**
   * Zambeel's cash-on-delivery tax, as a percent of the amount the courier collects, taken from
   * your payout (Pakistan 4%, Dec 2026; 0 elsewhere). Built into the price like the margin.
   */
  codFeePercent: number;
  /** "Ships from …" variant name for products without colours/sizes. */
  shipsFrom: string;
}

export const GULF_CHAPTERS: Record<GulfMarket, GulfChapter> = {
  SA: {
    market: "SA",
    zambeelCountry: "KSA",
    collection: "all-ksa-products",
    shipTo: "SA",
    zambeelCountryName: "Saudi Arabia",
    dialCode: "966",
    mobile: /^5\d{8}$/,
    currency: "SAR",
    tag: "sa",
    path: "sa",
    name: "Saudi Arabia",
    lang: "en-SA",
    env: "SA",
    defaultShipping: 26,
    defaultMinPrice: 29,
    deliveryDays: [1, 3],
    codFeePercent: 0,
    shipsFrom: "Ships from the Gulf",
  },
  AE: {
    market: "AE",
    zambeelCountry: "UAE",
    collection: "all-uae-products",
    shipTo: "AE",
    zambeelCountryName: "United Arab Emirates",
    dialCode: "971",
    mobile: /^5\d{8}$/,
    currency: "AED",
    tag: "ae",
    path: "ae",
    name: "UAE",
    lang: "en-AE",
    env: "AE",
    defaultShipping: 20,
    defaultMinPrice: 29,
    deliveryDays: [1, 3],
    codFeePercent: 0,
    shipsFrom: "Ships from the Gulf",
  },
  // Pakistan (docs/PK.md): Zambeel's Pakistan warehouse and Pakistani vendors, PKR 220 per parcel
  // (charged on delivered AND returned parcels), 4% COD tax, 2-4 days (Zambeel portal, Dec 8, 2026).
  PK: {
    market: "PK",
    zambeelCountry: "PAK",
    collection: "all-pakistan-products",
    shipTo: "PK",
    zambeelCountryName: "Pakistan",
    dialCode: "92",
    mobile: /^3\d{9}$/,
    currency: "PKR",
    tag: "pk",
    path: "pk",
    name: "Pakistan",
    lang: "en-PK",
    env: "PK",
    defaultShipping: 220,
    defaultMinPrice: 499,
    deliveryDays: [2, 4],
    codFeePercent: 4,
    shipsFrom: "Ships from Pakistan",
  },
};

export const GULF_LIST: GulfChapter[] = Object.values(GULF_CHAPTERS);
/** Currencies of the Gulf chapters, for "has stock in a non-US market" checks. */
export const GULF_CURRENCIES: string[] = GULF_LIST.map((c) => c.currency);

/** The Zambeel chapter for a website market ("SA", "AE", "PK"), or null for every other market. */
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
  /** Zambeel's cash-on-delivery tax (% of the collected amount), built into the price. */
  codFeePercent: number;
}

type Env = Record<string, string | undefined>;

/** Default minimum margin for the Gulf chapters (see GulfSettings.minMarginPercent). */
export const GULF_DEFAULT_MARGIN = 40;

/**
 * A Gulf chapter's pricing settings from the server env. Every setting has a default, so the
 * chapter works as soon as its sync is switched on. Names: SA_SHIPPING_ESTIMATE_SAR,
 * SA_MIN_MARGIN_PERCENT (40), SA_TAX_PERCENT (0), SA_MIN_PRICE_SAR; the same with AE_/AED and
 * PK_/PKR, plus PK_COD_FEE_PERCENT (4).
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
    codFeePercent: num(`${c.env}_COD_FEE_PERCENT`, c.codFeePercent, (n) => n >= 0 && n < 20),
  };
}

/**
 * Selling price in SAR/AED/PKR for a Zambeel price (already in that currency): Zambeel price +
 * delivery, priced for the margin, grossed up for Zambeel's COD tax when there is one (Pakistan 4%),
 * VAT on top when set, then a shelf price ending in 9 (AED 77.40 → AED 79).
 * Example (UAE, AED 15 towel, AED 20 delivery, 40%): 35 ÷ 0.60 = 58.34 → AED 59.
 * Example (Pakistan, PKR 820 lint remover, PKR 220 delivery, 40%, 4% COD tax):
 * 1,040 ÷ 0.60 ÷ 0.96 = 1,805.56 → PKR 1,809.
 */
export function gulfPrice(
  zambeelPrice: number,
  s: GulfSettings,
): { cost: number; shipping: number; price: number; vat: number } | null {
  if (!(zambeelPrice > 0) || !Number.isFinite(zambeelPrice)) return null;
  const cost = Math.round(zambeelPrice * 100) / 100;
  const net =
    computePrice(cost, s.shipping, 0, s.minMarginPercent) / (1 - (s.codFeePercent ?? 0) / 100);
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
 * (971501234567 / 966501234567 / 923001234567). Accepts "+971 50 123 4567", "050 123 4567",
 * "0501234567", "00971501234567", and for Pakistan "0300 1234567", "+92 300 1234567".
 * Returns null unless it is a mobile number of that country (UAE 5x, Saudi 5x, Pakistan 3x).
 */
export function normalizeGulfPhone(c: GulfChapter, value: string): string | null {
  let d = String(value ?? "").replace(/[\s\-().+]/g, "");
  if (!/^\d+$/.test(d)) return null;
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith(c.dialCode)) d = d.slice(c.dialCode.length);
  if (d.startsWith("0")) d = d.slice(1);
  return c.mobile.test(d) ? `${c.dialCode}${d}` : null;
}
