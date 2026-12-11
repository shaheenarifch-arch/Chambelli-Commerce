/**
 * Warehouse chapters added Dec 2026: Mexico (MXN) and Australia (AUD), each from that country's
 * own CJ warehouse, and Malaysia (MYR) and Indonesia (IDR), both from CJ's China warehouse because
 * CJ holds almost no stock in either country. Each is priced in its currency with delivery built
 * in, like the Germany chapter (docs/DE.md). One row per country, so the sync, approval, catalog,
 * product page and checkout all read the same table.
 * Brazil (BRL, Dec 10, 2026) also ships from CJ's China warehouse (CJ has 4 products in stock in
 * Brazil); a local Brazil dropshipper may be added later as an extra source. Help: docs/BR.md
 * Pure (no database), so it is unit tested. Help: docs/MX-AU.md, docs/MY-ID.md
 */
import { ukPrice } from "./uk.js";
import { ending99 } from "./math.js";

export type ChapterMarket = "MX" | "AU" | "MY" | "ID" | "BR";

export interface WarehouseChapter {
  /** Chambelli market code on websites and the variant SKU suffix ("<sku>-MX"). */
  market: ChapterMarket;
  /** CJ warehouse country the stock comes from ("CN" for Malaysia, Indonesia and Brazil). */
  country: string;
  /** The country that orders are delivered to (checkout accepts only this). */
  shipTo: ChapterMarket;
  /** Where it ships from, for the variant name "Ships from …". */
  shipsFrom: string;
  currency: "MXN" | "AUD" | "MYR" | "IDR" | "BRL";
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
  /** PayPal takes this currency from a non-local account (MYR and BRL are in-country only, IDR not offered). */
  paypal: boolean;
  /** Usual delivery time in business days, shown on the product page. */
  deliveryDays: [number, number];
  /** Rounds a price to how shelf prices look in the country (.99 endings; whole rupiah for IDR). */
  shelfPrice(price: number): number;
  /**
   * Customs needs the shopper's tax ID on every parcel (Brazil: CPF). Checkout then asks for it
   * and the hub shows it on the order, to copy into CJ.
   */
  taxId?: "CPF";
}

export const WAREHOUSE_CHAPTERS: Record<ChapterMarket, WarehouseChapter> = {
  MX: {
    market: "MX",
    country: "MX",
    shipTo: "MX",
    shipsFrom: "Mexico",
    currency: "MXN",
    tag: "mx",
    path: "mx",
    name: "Mexico",
    lang: "es-MX",
    env: "MX",
    defaultMinPrice: 199,
    paypal: true,
    deliveryDays: [5, 10],
    shelfPrice: ending99,
  },
  AU: {
    market: "AU",
    country: "AU",
    shipTo: "AU",
    shipsFrom: "Australia",
    currency: "AUD",
    tag: "au",
    path: "au",
    name: "Australia",
    lang: "en-AU",
    env: "AU",
    defaultMinPrice: 15,
    paypal: true,
    deliveryDays: [5, 10],
    shelfPrice: ending99,
  },
  // Malaysia and Indonesia (Dec 2026): CJ's China warehouse, delivery from China built into prices.
  MY: {
    market: "MY",
    country: "CN",
    shipTo: "MY",
    shipsFrom: "China",
    currency: "MYR",
    tag: "my",
    path: "my",
    name: "Malaysia",
    lang: "en-MY",
    env: "MY",
    defaultMinPrice: 29,
    paypal: false,
    deliveryDays: [7, 15],
    shelfPrice: ending99,
  },
  ID: {
    market: "ID",
    country: "CN",
    shipTo: "ID",
    shipsFrom: "China",
    currency: "IDR",
    tag: "id",
    path: "id",
    name: "Indonesia",
    lang: "id-ID",
    env: "ID",
    defaultMinPrice: 99000,
    paypal: false,
    deliveryDays: [7, 15],
    shelfPrice: rupiahPrice,
  },
  // Brazil (Dec 10, 2026): CJ's China warehouse, delivery from China built into prices, card only.
  // Brazilian import tax may be charged to the shopper on delivery (the product page says so).
  BR: {
    market: "BR",
    country: "CN",
    shipTo: "BR",
    shipsFrom: "China",
    currency: "BRL",
    tag: "br",
    path: "br",
    name: "Brazil",
    lang: "pt-BR",
    env: "BR",
    defaultMinPrice: 49,
    paypal: false,
    deliveryDays: [10, 20],
    shelfPrice: ending99,
    taxId: "CPF",
  },
};

/** Indonesian shelf price: rounded up to the next Rp 1,000, ending in 900 (Rp 154.321 → Rp 154.900). */
export function rupiahPrice(price: number): number {
  if (!(price > 0)) return price;
  const up = Math.ceil(price / 1000) * 1000 - 100;
  return up >= price ? up : up + 1000;
}

export const CHAPTER_LIST: WarehouseChapter[] = Object.values(WAREHOUSE_CHAPTERS);
/** Currencies of the chapters, for "has stock in a non-US market" checks. */
export const CHAPTER_CURRENCIES: string[] = CHAPTER_LIST.map((c) => c.currency);

/** The chapter for a website market ("MX", "AU", "MY", "ID", "BR"), or null for US/UK/DE/CA. */
export function chapterFor(market: string | null | undefined): WarehouseChapter | null {
  return (WAREHOUSE_CHAPTERS as Record<string, WarehouseChapter | undefined>)[market ?? ""] ?? null;
}

export interface ChapterSettings {
  /** CJ's USD cost × this = cost in the chapter currency. */
  rate: number;
  /** Average CJ delivery cost to a shopper in the country (from China for MY/ID), built into every price. */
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
 * Postcode check for a chapter's checkout: Mexico, Malaysia and Indonesia use 5 digits,
 * Australia 4, Brazil 8 (CEP, kept as 00000-000). Returns the cleaned postcode, or null when it
 * is not a valid shape.
 */
export function normalizeChapterPostcode(c: WarehouseChapter, value: string): string | null {
  const v = String(value ?? "").replace(/\s+/g, "");
  if (c.shipTo === "AU") return /^\d{4}$/.test(v) && v !== "0000" ? v : null;
  if (c.shipTo === "BR") {
    const d = v.replace(/-/g, "");
    return /^\d{8}$/.test(d) && d !== "00000000" ? `${d.slice(0, 5)}-${d.slice(5)}` : null;
  }
  return /^\d{5}$/.test(v) && v !== "00000" ? v : null;
}

/**
 * Brazilian CPF check (11 digits with two check digits; all-same-digit numbers are invalid).
 * Returns the CPF as 000.000.000-00, or null when it is not a real CPF.
 */
export function normalizeCpf(value: string): string | null {
  const d = String(value ?? "").replace(/\D/g, "");
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return null;
  const check = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  if (check(9) !== Number(d[9]) || check(10) !== Number(d[10])) return null;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}
