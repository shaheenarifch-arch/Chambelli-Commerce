import { z } from "zod";

const CJItem = z.object({
  pid: z.string(),
  productSku: z.string().nullish(),
  productNameEn: z.string().nullish(),
  productImage: z.string().nullish(),
  sellPrice: z.union([z.string(), z.number()]).nullish(),
  categoryId: z.string().nullish(),
  categoryName: z.string().nullish(),
});
export type CJItem = z.infer<typeof CJItem>;

// One row of CJ's My Product List (the "Added Products" page in the CJ dashboard).
const MyProduct = z.object({
  productId: z.string(),
  sku: z.string().nullish(),
  nameEn: z.string().nullish(),
  productName: z.string().nullish(),
  bigImage: z.string().nullish(),
  sellPrice: z.union([z.string(), z.number()]).nullish(),
});

/**
 * CJ prices arrive as numbers, numeric strings, or ranges such as "1.20-3.40".
 * Returns the lowest price in the value, or 0 when nothing usable is present.
 */
export function parseCJPrice(value: string | number | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : 0;
  if (!value) return 0;
  const nums = (value.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => n > 0);
  return nums.length ? Math.min(...nums) : 0;
}

export interface ProductFilter {
  /** Keyword search on the English product name. */
  productNameEn?: string;
  /** Warehouse country, e.g. "US" for USA-warehouse stock. */
  countryCode?: string;
}

interface CJCategoryNode {
  categoryFirstId?: string;
  categoryFirstName?: string;
  categoryFirstList?: Array<{
    categorySecondId?: string;
    categorySecondName?: string;
    categorySecondList?: Array<{ categoryId?: string; categoryName?: string }>;
  }>;
}
export type CJCategoryTree = CJCategoryNode[];

/** Compare category names loosely: "Home, Garden & Furniture" == "home garden and furniture". */
export function normalizeCategory(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Map every CJ category id (any level) to its top-level category name. */
export function topCategoryIndex(tree: CJCategoryTree): Map<string, string> {
  const index = new Map<string, string>();
  for (const first of tree) {
    const top = first.categoryFirstName?.trim();
    if (!top) continue;
    if (first.categoryFirstId) index.set(first.categoryFirstId, top);
    for (const second of first.categoryFirstList ?? []) {
      if (second.categorySecondId) index.set(second.categorySecondId, top);
      for (const third of second.categorySecondList ?? []) {
        if (third.categoryId) index.set(third.categoryId, top);
      }
    }
  }
  return index;
}

export interface SiteMapEntry {
  slug: string;
  name: string;
  domain: string;
  cjCategories: string[];
  terms: string[];
  /**
   * Which market the site sells to: "US" (default, CJ US warehouse, USD), "UK" (CJ UK
   * warehouse, GBP) or "DE" (CJ Germany warehouse, EUR; docs/DE.md). UK and Germany sites only
   * get products from their own warehouse sync and need titleMatch words. "MX" (Mexico, MXN) and
   * "AU" (Australia, AUD) work the same way with their own country's warehouse (docs/MX-AU.md);
   * "MY" (Malaysia, MYR), "ID" (Indonesia, IDR) and "BR" (Brazil, BRL) with CJ's China warehouse
   * (docs/MY-ID.md, docs/BR.md);
   * "CA" (Canada, CAD) with the Canada sync's products (docs/CHAMBELLI-COM.md).
   */
  market?: "US" | "UK" | "DE" | "CA" | "MX" | "AU" | "MY" | "ID" | "BR";
  /** When set, a product title must contain one of these words (e.g. "safe" for firearmsafety.us). */
  titleMatch?: string[];
  /** Never link a product whose title contains one of these words. */
  titleExclude?: string[];
}
export interface SiteMap {
  /** Most products per site carousel (50). */
  productsPerSite: number;
  /** Fewest products a site should have; the dashboard flags sites below it (30). */
  minProductsPerSite?: number;
  /**
   * Words whose products belong to one site only, e.g. { "shorts": "shopdress" }: every other
   * site treats the word as a titleExclude. Help: docs/CJ-SITE-MAP.md
   */
  onlyOnSite?: Record<string, string>;
  sites: SiteMapEntry[];
}

/** Adds each onlyOnSite word to the titleExclude list of every other site. */
export function applyOnlyOnSite(map: SiteMap): SiteMap {
  const rules = Object.entries(map.onlyOnSite ?? {});
  if (!rules.length) return map;
  return {
    ...map,
    sites: map.sites.map((s) => {
      const extra = rules.filter(([, slug]) => slug !== s.slug).map(([word]) => word);
      return extra.length ? { ...s, titleExclude: [...(s.titleExclude ?? []), ...extra] } : s;
    }),
  };
}

/**
 * True when the title contains the word (or phrase) as a whole word, plurals included:
 * "safe" matches "Gun Safe" and "2 Safes" but not "Safety Pad"; "pill" no longer matches
 * "pillow" and "brace" no longer matches "bracelet". Help: docs/CJ-SITE-MAP.md
 */
export function hasWord(title: string, word: string): boolean {
  const w = word.trim().toLowerCase();
  if (!w) return false;
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // "party" also matches "parties"; other words also match "-s" and "-es" plurals.
  const body = w.endsWith("y") ? `(?:${esc}s?|${esc.slice(0, -1)}ies)` : `${esc}(?:s|es)?`;
  return new RegExp(`(?<![a-z0-9])${body}(?![a-z0-9])`).test(title.toLowerCase());
}

// Words that only show up in CJ suppliers' shipping notes, never in a real product name.
const SUPPLIER_NOTE =
  /iktok|\btemu\b|\btmeu\b|self[\s-]*(?:pick|uockup)|logio|logiaq|pick-up service|walmart|amazon shipping|unable ship|usps|designated logistics|alternate code|prohibits? sales?\b|no orders will be/i;
const OPEN = "([（【";
const BRACKETED = /\s*[([（【][^()[\]（）【】]*[)\]）】]/g;
const UNCLOSED_AT_END = /\s*[([（【][^()[\]（）【】]*$/;

/**
 * Strips CJ suppliers' shipping notes from a product title before shoppers see it, e.g.
 * "Wind Chime(TikTok, temu pick-up service)" -> "Wind Chime", or a "[Unable ship on weekends,
 * TK/TEMU only for pi" cut off at the end. Real bracketed text like "(2 Pack)" is kept.
 * Help: docs/CJ-SITE-MAP.md
 */
export function cleanSupplierNotes(title: string): string {
  let t = title.replace(BRACKETED, (m) => (SUPPLIER_NOTE.test(m) ? " " : m));
  const tail = t.match(UNCLOSED_AT_END);
  if (tail && SUPPLIER_NOTE.test(tail[0])) t = t.slice(0, tail.index);
  t = t
    .replace(/^\s*no provide self pick-up\.?\s*/i, "")
    .replace(/\s*\b(?:TikTok|temu)[, ]+(?:temu|TikTok)? ?pick-up service\b/gi, " ")
    .replace(/\s*[A-Za-z]*ikTok,\s*[A-Za-z]*ikTok,[^,]*?(?:Logio\w*|$)/gi, " ");
  t = t.replace(/\s+/g, " ").trim();
  // A note cut off inside an unclosed bracket can leave a stray bracket or comma behind.
  while (t && (OPEN.includes(t.at(-1)!) || ",，;-–".includes(t.at(-1)!))) t = t.slice(0, -1).trim();
  return t || title.trim();
}

/** True when a product title passes a site's titleMatch / titleExclude rules (whole words). */
export function titleFitsSite(
  title: string,
  site: Pick<SiteMapEntry, "titleMatch" | "titleExclude">,
): boolean {
  if (site.titleExclude?.some((w) => hasWord(title, w))) return false;
  if (site.titleMatch?.length) return site.titleMatch.some((w) => hasWord(title, w));
  return true;
}

// CJ categories that always go to shopdress.us when they come from your CJ "Added Products".
const CLOTHING = ["Women's Clothing", "Men's Clothing"].map((c) => normalizeCategory(c));

/**
 * Where a product from your CJ "Added Products" goes live (Shaheen, Dec 2026): clothing (CJ
 * Women's/Men's Clothing, or a shopdress onlyOnSite word such as "shorts") on shopdress.us,
 * which also shows it on chambelli.com; everything else on chambelli.com only.
 * Help: docs/CJ-SITE-MAP.md
 */
export function addedProductStore(
  map: SiteMap,
  product: { title: string; category: string },
): "shopdress" | "chambelli" {
  for (const [word, slug] of Object.entries(map.onlyOnSite ?? {}))
    if (slug === "shopdress" && hasWord(product.title, word)) return "shopdress";
  return CLOTHING.includes(normalizeCategory(product.category)) ? "shopdress" : "chambelli";
}

/** Sites that a product in this CJ top-level category should be offered to. */
export function sitesForCategory(map: SiteMap, topCategory: string): SiteMapEntry[] {
  const want = normalizeCategory(topCategory);
  return map.sites.filter((s) => s.cjCategories.some((c) => normalizeCategory(c) === want));
}

/** Options for listing products held in one country's warehouses (for example CA for Canada). */
export interface CJListOptions {
  /** Two-letter warehouse country, e.g. "CA". Only products with stock there are returned. */
  countryCode?: string;
  /** Smallest warehouse stock to include (inclusive). */
  minInventory?: number;
}

const CJInventory = z.object({
  countryCode: z.string().nullish(),
  totalInventory: z.union([z.number(), z.string()]).nullish(),
});
const CJProductDetail = z.object({
  variants: z
    .array(z.object({ inventories: z.array(CJInventory).nullish() }).passthrough())
    .nullish(),
});

/**
 * Sum the stock a CJ product detail reports for one warehouse country.
 * Returns 0 when the detail has no inventory for that country.
 */
export function countryStock(detail: unknown, countryCode: string): number {
  const parsed = CJProductDetail.safeParse(detail);
  if (!parsed.success) return 0;
  const code = countryCode.toUpperCase();
  let total = 0;
  for (const v of parsed.data.variants ?? []) {
    for (const inv of v.inventories ?? []) {
      if ((inv.countryCode ?? "").toUpperCase() !== code) continue;
      const n = Number(inv.totalInventory ?? 0);
      if (Number.isFinite(n) && n > 0) total += Math.floor(n);
    }
  }
  return total;
}

const CJWarehouse = z.object({
  countryCode: z.string().nullish(),
  totalInventoryNum: z.union([z.number(), z.string()]).nullish(),
});

/** Add up CJ stock per warehouse country from a /product/stock/queryBySku response. */
export function warehouseTotals(data: unknown): Record<string, number> {
  const rows = z.array(CJWarehouse).safeParse(Array.isArray(data) ? data : []);
  const totals: Record<string, number> = {};
  if (!rows.success) return totals;
  for (const r of rows.data) {
    const code = (r.countryCode ?? "").toUpperCase();
    const n = Number(r.totalInventoryNum ?? 0);
    if (!code || !Number.isFinite(n) || n <= 0) continue;
    totals[code] = (totals[code] ?? 0) + Math.floor(n);
  }
  return totals;
}

/**
 * Stock per warehouse country from a /product/stock/getInventoryByPid response.
 * Uses the product-level `inventories` list: CJ's per-variant inventories (in /product/query)
 * often leave out the US warehouse, which made every US product look out of stock.
 */
export function inventoryByPidTotals(data: unknown): Record<string, number> {
  const list = (data as { inventories?: unknown } | null)?.inventories;
  return warehouseTotals(Array.isArray(list) ? list : []);
}

export interface CJOrderResult {
  orderId: string;
  orderStatus: string | null;
  amountUsd: number | null;
}

/** What CJ reports about one order's shipment (from getOrderDetail). */
export interface CJOrderDetail {
  orderId: string | null;
  /** CREATED, IN_CART, UNPAID, UNSHIPPED, SHIPPED, DELIVERED or CANCELLED. */
  orderStatus: string | null;
  trackNumber: string | null;
  logisticName: string | null;
  trackingUrl: string | null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Reads CJ's order detail payload; null when there is no order in it. */
export function parseOrderDetail(data: unknown): CJOrderDetail | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const orderId = str(d.orderId) ?? str(d.cjOrderId);
  const orderStatus = str(d.orderStatus)?.toUpperCase() ?? null;
  if (!orderId && !orderStatus) return null;
  const url = str(d.trackingUrl);
  return {
    orderId,
    orderStatus,
    trackNumber: str(d.trackNumber),
    logisticName: str(d.logisticName) ?? str(d.trackingProvider),
    trackingUrl: url && /^https?:\/\//i.test(url) ? url : null,
  };
}

export interface CJVariantInfo {
  vid: string;
  pid: string | null;
  sku: string;
  name: string;
  image: string | null;
  /** CJ price in USD. */
  cost: number;
  /** Stock per warehouse country, when CJ sent it with the variant (Product Details). */
  stock?: Record<string, number>;
}

const CJVariant = z.object({
  vid: z.string(),
  pid: z.string().nullish(),
  variantSku: z.string().nullish(),
  variantNameEn: z.string().nullish(),
  variantImage: z.string().nullish(),
  variantKey: z.string().nullish(),
  variantSellPrice: z.union([z.number(), z.string()]).nullish(),
});

/** One size/colour of a CJ product, with its option values (e.g. ["Red", "M"]). */
export interface CJProductVariant extends CJVariantInfo {
  options: string[];
}

/**
 * Option values from a CJ variant key such as "Red-M" -> ["Red", "M"]. Falls back to the
 * English variant name with the product title removed. Empty when there is nothing usable.
 */
export function variantOptions(key: string | null | undefined, name?: string | null): string[] {
  const raw = (key ?? "").trim() || (name ?? "").trim();
  if (!raw) return [];
  return raw
    .split(/\s*-\s*/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 3);
}

/** Every priced variant from a /product/variant/query response (sizes, colours, ...). */
export function allProductVariants(data: unknown): CJProductVariant[] {
  const out: CJProductVariant[] = [];
  const list = Array.isArray(data) ? data : [];
  for (const row of list) {
    const r = CJVariant.safeParse(row);
    if (!r.success) continue;
    const v = r.data;
    const cost = parseCJPrice(v.variantSellPrice ?? undefined);
    if (!(cost > 0)) continue;
    out.push({
      vid: v.vid,
      pid: v.pid ?? null,
      sku: v.variantSku ?? "",
      name: v.variantNameEn ?? "",
      image: v.variantImage ?? null,
      cost,
      options: variantOptions(v.variantKey, null),
    });
  }
  return out;
}

const CJVariantInventory = z.object({
  vid: z.string(),
  inventory: z
    .array(CJWarehouse.extend({ totalInventory: z.union([z.number(), z.string()]).nullish() }))
    .nullish(),
});

/**
 * Stock per variant (vid) in one warehouse country from a /product/stock/getInventoryByPid
 * response (its `variantInventories` list). `known` is false when CJ sent no per-variant data.
 */
export function variantStockByVidIn(
  data: unknown,
  countryCode: string,
): { known: boolean; byVid: Record<string, number> } {
  const list = (data as { variantInventories?: unknown } | null)?.variantInventories;
  const byVid: Record<string, number> = {};
  if (!Array.isArray(list) || !list.length) return { known: false, byVid };
  const code = countryCode.toUpperCase();
  for (const row of list) {
    const r = CJVariantInventory.safeParse(row);
    if (!r.success) continue;
    let n = 0;
    for (const inv of r.data.inventory ?? []) {
      if ((inv.countryCode ?? "").toUpperCase() !== code) continue;
      const q = Number(inv.totalInventoryNum ?? inv.totalInventory ?? 0);
      if (Number.isFinite(q) && q > 0) n += Math.floor(q);
    }
    byVid[r.data.vid] = n;
  }
  return { known: Object.keys(byVid).length > 0, byVid };
}

/**
 * The variant with this SKU from a /product/query (Product Details) response, with its product's
 * pid and its stock per warehouse country. Null when the product has no such priced variant.
 */
export function variantFromProduct(data: unknown, sku: string): CJVariantInfo | null {
  const p = z
    .object({ pid: z.string().nullish(), variants: z.array(z.unknown()).nullish() })
    .safeParse(data);
  if (!p.success) return null;
  const want = sku.trim().toUpperCase();
  for (const raw of p.data.variants ?? []) {
    const v = CJVariant.extend({ inventories: z.array(CJInventory).nullish() }).safeParse(raw);
    if (!v.success || (v.data.variantSku ?? "").toUpperCase() !== want) continue;
    const cost = parseCJPrice(v.data.variantSellPrice ?? undefined);
    if (cost <= 0) return null;
    const stock: Record<string, number> = {};
    for (const inv of v.data.inventories ?? []) {
      const code = (inv.countryCode ?? "").toUpperCase();
      const n = Number(inv.totalInventory ?? 0);
      if (code && Number.isFinite(n) && n > 0) stock[code] = (stock[code] ?? 0) + Math.floor(n);
    }
    return {
      vid: v.data.vid,
      pid: v.data.pid ?? p.data.pid ?? null,
      sku: v.data.variantSku ?? "",
      name: v.data.variantNameEn ?? "",
      image: v.data.variantImage ?? null,
      cost,
      stock: v.data.inventories ? stock : undefined,
    };
  }
  return null;
}

/** A size/colour of a product with its option values and stock per warehouse country. */
export interface CJStockedVariant extends CJVariantInfo {
  values: string[];
  stock: Record<string, number>;
}

/**
 * Every priced variant from a /product/query (Product Details) response, with option values
 * (split by `groups` option names, as optionValues does) and stock per warehouse country.
 */
export function variantsWithStock(data: unknown, groups: number): CJStockedVariant[] {
  const p = z
    .object({ pid: z.string().nullish(), variants: z.array(z.unknown()).nullish() })
    .safeParse(data);
  if (!p.success) return [];
  const out: CJStockedVariant[] = [];
  const seen = new Set<string>();
  for (const raw of p.data.variants ?? []) {
    const v = CJVariant.extend({ inventories: z.array(CJInventory).nullish() }).safeParse(raw);
    if (!v.success || !v.data.variantSku || seen.has(v.data.variantSku)) continue;
    const cost = parseCJPrice(v.data.variantSellPrice ?? undefined);
    if (!(cost > 0)) continue;
    seen.add(v.data.variantSku);
    const stock: Record<string, number> = {};
    for (const inv of v.data.inventories ?? []) {
      const code = (inv.countryCode ?? "").toUpperCase();
      const n = Number(inv.totalInventory ?? 0);
      if (code && Number.isFinite(n) && n > 0) stock[code] = (stock[code] ?? 0) + Math.floor(n);
    }
    const name = v.data.variantNameEn ?? "";
    out.push({
      vid: v.data.vid,
      pid: v.data.pid ?? p.data.pid ?? null,
      sku: v.data.variantSku,
      name,
      image: v.data.variantImage ?? null,
      cost,
      stock,
      values: optionValues(v.data.variantKey ?? null, name, Math.max(1, groups)),
    });
  }
  return out;
}

/** First usable variant from a /product/variant/query response. */
export function firstVariant(data: unknown): CJVariantInfo | null {
  const rows = z.array(CJVariant).safeParse(Array.isArray(data) ? data : []);
  if (!rows.success) return null;
  for (const v of rows.data) {
    const cost = parseCJPrice(v.variantSellPrice ?? undefined);
    if (cost > 0)
      return {
        vid: v.vid,
        pid: v.pid ?? null,
        sku: v.variantSku ?? "",
        name: v.variantNameEn ?? "",
        image: v.variantImage ?? null,
        cost,
      };
  }
  return null;
}

/** One CJ colour/size with its option values (e.g. ["Red", "L"]). */
export interface CJOption extends CJVariantInfo {
  values: string[];
}

/**
 * Splits CJ's variantKey ("Red-L") into option values, matching the number of option names
 * (productKeyEn "Color-Size"). When it can't be split cleanly, the whole key (or the variant
 * name) is one value, so nothing is ever mislabelled.
 */
export function optionValues(key: string | null, name: string, groups: number): string[] {
  const k = (key ?? "").trim();
  if (!k) return [name.trim() || "Standard"];
  if (groups > 1) {
    const parts = k.split("-").map((x) => x.trim());
    if (parts.length === groups && parts.every(Boolean)) return parts;
  }
  return [k];
}

/**
 * Every priced, distinct variant from a /product/variant/query response, in CJ's order.
 * Variants without a price or SKU are left out (CJ can't sell them).
 */
export function allVariants(data: unknown, groups: number): CJOption[] {
  const rows = z.array(CJVariant).safeParse(Array.isArray(data) ? data : []);
  if (!rows.success) return [];
  const out: CJOption[] = [];
  const seen = new Set<string>();
  for (const v of rows.data) {
    const cost = parseCJPrice(v.variantSellPrice ?? undefined);
    const sku = (v.variantSku ?? "").trim();
    if (!(cost > 0) || !sku || seen.has(sku)) continue;
    seen.add(sku);
    const name = (v.variantNameEn ?? "").trim();
    out.push({
      vid: v.vid,
      pid: v.pid ?? null,
      sku,
      name: name || (v.variantKey ?? sku),
      image: v.variantImage ?? null,
      cost,
      values: optionValues(v.variantKey ?? null, name, groups),
    });
  }
  return out;
}

/** Option group names from CJ's productKeyEn ("Color-Size" -> ["Color", "Size"]). */
export function optionNames(productKeyEn: string | null | undefined): string[] {
  const k = (productKeyEn ?? "").trim();
  if (!k) return [];
  return k
    .split("-")
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 3);
}

const CJVariantStock = z.object({
  vid: z.string(),
  inventory: z
    .array(
      z.object({
        countryCode: z.string().nullish(),
        totalInventory: z.union([z.number(), z.string()]).nullish(),
        totalInventoryNum: z.union([z.number(), z.string()]).nullish(),
      }),
    )
    .nullish(),
});

/**
 * Per-variant stock by warehouse country from /product/stock/getInventoryByPid
 * ({ vid: { US: 12, CN: 400 } }). CJ often leaves the US warehouse out of this list even when
 * the product has US stock, so callers check a country against the product total and ask
 * per SKU (stockBySku) when it is missing here.
 */
export function variantStockByVid(data: unknown): Record<string, Record<string, number>> {
  const list = (data as { variantInventories?: unknown } | null)?.variantInventories;
  const rows = z.array(CJVariantStock).safeParse(Array.isArray(list) ? list : []);
  const out: Record<string, Record<string, number>> = {};
  if (!rows.success) return out;
  for (const r of rows.data) {
    const t = (out[r.vid] ??= {});
    for (const inv of r.inventory ?? []) {
      const code = (inv.countryCode ?? "").toUpperCase();
      const n = Number(inv.totalInventory ?? inv.totalInventoryNum ?? 0);
      // A listed zero is kept: it means "sold out there", not "unknown".
      if (!code || !Number.isFinite(n)) continue;
      t[code] = (t[code] ?? 0) + Math.max(0, Math.floor(n));
    }
  }
  return out;
}

export interface CJProductInfo {
  title: string;
  description: string | null;
  images: string[];
  /** Option group names, e.g. ["Color", "Size"]; empty when CJ gives none. */
  optionNames: string[];
}

const CJProduct = z.object({
  productNameEn: z.string().nullish(),
  description: z.string().nullish(),
  productImage: z.string().nullish(),
  productImageSet: z.union([z.array(z.string()), z.string()]).nullish(),
  productKeyEn: z.string().nullish(),
});

/** One size row of a CJ size chart: measurements in cm (or g) and inches (or lb). */
export interface SizeChartRow {
  size: string;
  /** Same size in other countries' systems, e.g. { "EU US": "M" }. */
  equivalents: Record<string, string>;
  values: Array<{ name: string; metric: string; imperial: string; unit: string }>;
}

/** A product's size chart from CJ (/product/sizeChart/query). */
export interface SizeChart {
  /** What the rows are laid out by, usually "Size". */
  base: string;
  params: string[];
  rows: SizeChartRow[];
}

const CJSizeChart = z.object({
  configured: z.boolean().nullish(),
  baseVariantKey: z.string().nullish(),
  sizeParams: z.array(z.string()).nullish(),
  paramUnits: z.record(z.string(), z.string()).nullish(),
  chartData: z
    .array(
      z.object({
        baseValue: z.union([z.string(), z.number()]),
        areaValues: z
          .array(z.object({ country: z.string().nullish(), value: z.unknown() }))
          .nullish(),
        paramValues: z
          .array(
            z.object({
              paramName: z.string(),
              unitCode: z.string().nullish(),
              main: z.unknown(),
              sub: z.unknown(),
            }),
          )
          .nullish(),
      }),
    )
    .nullish(),
});

const cell = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/**
 * CJ's size chart for a product, or null when CJ has none (configured = false) or it has no
 * usable rows. Measurements: `metric` is cm (or g), `imperial` is inches (or lb).
 * Help: https://developers.cjdropshipping.com/en/api/api2/api/product.html (1.13)
 */
export function sizeChartFrom(data: unknown): SizeChart | null {
  const c = CJSizeChart.safeParse(data);
  if (!c.success || c.data.configured === false) return null;
  const rows: SizeChartRow[] = [];
  for (const r of c.data.chartData ?? []) {
    const size = cell(r.baseValue);
    if (!size) continue;
    const equivalents: Record<string, string> = {};
    for (const a of r.areaValues ?? []) {
      const country = cell(a.country);
      const value = cell(a.value);
      if (country && value) equivalents[country] = value;
    }
    const values = (r.paramValues ?? [])
      .map((v) => ({
        // CJ spells some names wrongly ("Lenght"); keep them readable for shoppers.
        name: cell(v.paramName).replace(/^lenght$/i, "Length"),
        metric: cell(v.main),
        imperial: cell(v.sub),
        unit: cell(v.unitCode) || (c.data.paramUnits?.[v.paramName] ?? ""),
      }))
      .filter((v) => v.name && (v.metric || v.imperial));
    if (values.length) rows.push({ size, equivalents, values });
  }
  if (!rows.length) return null;
  const params = [...new Set(rows.flatMap((r) => r.values.map((v) => v.name)))];
  return { base: cell(c.data.baseVariantKey) || "Size", params, rows };
}

/**
 * The size chart as one line of text for an Amazon bullet or description, inches first:
 * "Size chart (inches / cm): S: Bust 39.4 in / 100 cm, Length 25.6 in / 65 cm; M: ..."
 */
export function sizeChartText(chart: SizeChart | null | undefined): string {
  if (!chart?.rows.length) return "";
  const length = (v: SizeChartRow["values"][number]) => {
    const weight = /^(g|kg|lb)$/i.test(v.unit);
    const imp = v.imperial ? `${v.imperial} ${weight ? "lb" : "in"}` : "";
    const met = v.metric ? `${v.metric} ${weight ? "g" : "cm"}` : "";
    return [imp, met].filter(Boolean).join(" / ");
  };
  const rows = chart.rows.map(
    (r) => `${r.size}: ${r.values.map((v) => `${v.name} ${length(v)}`).join(", ")}`,
  );
  return `Size chart (inches / cm): ${rows.join("; ")}`;
}

/** Title, description and real product photos from a /product/query response. */
export function productInfo(data: unknown): CJProductInfo | null {
  const p = CJProduct.safeParse(data);
  if (!p.success || !p.data.productNameEn) return null;
  let images: string[] = [];
  const set = p.data.productImageSet;
  if (Array.isArray(set)) images = set;
  else if (typeof set === "string") {
    try {
      const parsed: unknown = JSON.parse(set);
      if (Array.isArray(parsed)) images = parsed.filter((x): x is string => typeof x === "string");
    } catch {
      images = set.split(",").map((x) => x.trim());
    }
  }
  if (p.data.productImage && !images.includes(p.data.productImage))
    images.unshift(p.data.productImage);
  return {
    title: p.data.productNameEn,
    description: p.data.description ?? null,
    images: images.filter((u) => /^https?:\/\//.test(u)).slice(0, 8),
    optionNames: optionNames(p.data.productKeyEn),
  };
}

export class CJConnector {
  /**
   * @param token a fixed CJ access token, or a function that returns a valid one
   *   (cjTokenProvider in ./token.ts renews it automatically from CJ_API_KEY).
   */
  constructor(
    private token: string | (() => Promise<string>),
    private baseUrl: string,
  ) {
    if (!baseUrl) throw new Error("CJ_API_BASE_URL_REQUIRED");
  }

  private accessToken(): Promise<string> {
    return typeof this.token === "string" ? Promise.resolve(this.token) : this.token();
  }

  private async get(path: string): Promise<unknown> {
    const r = await fetch(`${this.baseUrl}${path}`, {
      headers: { "CJ-Access-Token": await this.accessToken() },
    });
    if (!r.ok) {
      // Keep CJ's own message so the hub shows why (e.g. "Param error", product removed).
      const err = (await r.json().catch(() => null)) as { message?: string } | null;
      throw new Error(`CJ_HTTP_${r.status}${err?.message ? `: ${err.message}` : ""}`);
    }
    const body = (await r.json()) as { result?: boolean; message?: string; data?: unknown };
    if (body.result === false) throw new Error(`CJ_API_ERROR: ${body.message ?? "unknown"}`);
    return body.data;
  }

  /** Stock CJ holds for a product in one warehouse country (e.g. "CA"). */
  async warehouseStock(pid: string, countryCode: string): Promise<number> {
    const code = countryCode.toUpperCase();
    try {
      // Product-level stock per warehouse (GET /product/stock/getInventoryByPid).
      const totals = inventoryByPidTotals(
        await this.get(`/product/stock/getInventoryByPid?${new URLSearchParams({ pid })}`),
      );
      return totals[code] ?? 0;
    } catch {
      // Fallback: per-variant inventories from the product detail.
      const q = new URLSearchParams({ pid, countryCode: code });
      return countryStock(await this.get(`/product/query?${q}`), code);
    }
  }

  /**
   * Creates a CJ order (POST /shopping/order/createOrderV2). With payType 3 the order is
   * created unpaid, to be paid in the CJ dashboard.
   */
  async createOrder(payload: Record<string, unknown>): Promise<CJOrderResult> {
    const r = await fetch(`${this.baseUrl}/shopping/order/createOrderV2`, {
      method: "POST",
      headers: { "CJ-Access-Token": await this.accessToken(), "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error(`CJ_HTTP_${r.status}`);
    const body = (await r.json()) as {
      result?: boolean;
      message?: string;
      data?: { orderId?: string; orderStatus?: string; orderAmount?: number | string };
    };
    if (body.result === false || !body.data?.orderId)
      throw new Error(`CJ_API_ERROR: ${body.message ?? "no order id returned"}`);
    const amount = Number(body.data.orderAmount);
    return {
      orderId: body.data.orderId,
      orderStatus: body.data.orderStatus ?? null,
      amountUsd: Number.isFinite(amount) ? amount : null,
    };
  }

  /**
   * A CJ order's status and tracking (GET /shopping/order/getOrderDetail). `orderId` may be
   * CJ's order id or our own order number, if that was used as the order number in CJ.
   * Returns null when CJ has no such order.
   */
  async orderDetail(orderId: string): Promise<CJOrderDetail | null> {
    let data: unknown;
    try {
      data = await this.get(`/shopping/order/getOrderDetail?${new URLSearchParams({ orderId })}`);
    } catch (e) {
      // CJ answers an unknown order with an API error rather than an empty result.
      if (e instanceof Error && /^CJ_(API_ERROR|HTTP_4)/.test(e.message)) return null;
      throw e;
    }
    return parseOrderDetail(data);
  }

  /**
   * Stock per warehouse country for a CJ SKU, e.g. { US: 120, CN: 5000 }.
   * Empty when CJ does not know the SKU.
   */
  async stockBySku(sku: string): Promise<Record<string, number>> {
    const data = await this.get(`/product/stock/queryBySku?${new URLSearchParams({ sku })}`);
    return warehouseTotals(data);
  }

  /** A CJ product's title, description and photos, or null when unknown. */
  async productByPid(pid: string): Promise<CJProductInfo | null> {
    return productInfo(await this.get(`/product/query?${new URLSearchParams({ pid })}`));
  }

  /** A CJ variant's cost (USD), name and image, or null when the SKU is unknown. */
  /**
   * A product's title, photos, option names and every size/colour with its stock per warehouse
   * country, from one Product Details call. Null when CJ has no such product.
   */
  async productWithVariants(
    pid: string,
  ): Promise<{ info: CJProductInfo; variants: CJStockedVariant[] } | null> {
    const data = await this.get(`/product/query?${new URLSearchParams({ pid })}`);
    const info = productInfo(data);
    if (!info) return null;
    return { info, variants: variantsWithStock(data, info.optionNames.length) };
  }

  /** CJ's size chart for a product, or null when CJ has none. */
  async sizeChart(pid: string): Promise<SizeChart | null> {
    return sizeChartFrom(
      await this.get(`/product/sizeChart/query?${new URLSearchParams({ pid })}`),
    );
  }

  async variantBySku(sku: string): Promise<CJVariantInfo | null> {
    // Product Details by variant SKU also returns the variant's stock per warehouse.
    // The older variant query (CJ_HTTP_400 since Dec 2026) is kept only as a fallback.
    try {
      const data = await this.get(`/product/query?${new URLSearchParams({ variantSku: sku })}`);
      const found = variantFromProduct(data, sku);
      if (found) return found;
    } catch (e) {
      if (!(e instanceof Error) || !e.message.startsWith("CJ_HTTP_4")) throw e;
    }
    const data = await this.get(
      `/product/variant/query?${new URLSearchParams({ variantSku: sku })}`,
    );
    return firstVariant(data);
  }

  /** Every priced variant (size/colour) of a CJ product. */
  async productVariantsByPid(pid: string): Promise<CJProductVariant[]> {
    return allProductVariants(
      await this.get(`/product/variant/query?${new URLSearchParams({ pid })}`),
    );
  }

  /**
   * Stock in one warehouse country for the whole product and for each variant (vid).
   * `known` is false when CJ gave no per-variant figures.
   */
  async stockByPid(
    pid: string,
    countryCode: string,
  ): Promise<{ total: number; known: boolean; byVid: Record<string, number> }> {
    const code = countryCode.toUpperCase();
    const data = await this.get(`/product/stock/getInventoryByPid?${new URLSearchParams({ pid })}`);
    const total = inventoryByPidTotals(data)[code] ?? 0;
    return { total, ...variantStockByVidIn(data, code) };
  }

  /** The first priced variant of a CJ product (its variant SKU, cost and photo), or null. */
  async firstVariantByPid(pid: string, countryCode?: string): Promise<CJVariantInfo | null> {
    // With a country code, CJ returns only variants stocked in that country's warehouse.
    const q = new URLSearchParams({ pid });
    if (countryCode) q.set("countryCode", countryCode.toUpperCase());
    try {
      const data = (await this.get(`/product/query?${q}`)) as {
        variants?: unknown;
      } | null;
      const found = firstVariant(data?.variants);
      if (found) return found;
    } catch (e) {
      if (!(e instanceof Error) || !e.message.startsWith("CJ_HTTP_4")) throw e;
    }
    return firstVariant(await this.get(`/product/variant/query?${q}`));
  }

  /** Every priced CJ variant of a product, split into option values (groups = option names). */
  async variantsByPid(pid: string, groups: number): Promise<CJOption[]> {
    return allVariants(
      await this.get(`/product/variant/query?${new URLSearchParams({ pid })}`),
      groups,
    );
  }

  /** Product totals and per-variant stock by warehouse country, in one CJ request. */
  async inventoryByPid(
    pid: string,
  ): Promise<{ totals: Record<string, number>; byVid: Record<string, Record<string, number>> }> {
    const data = await this.get(`/product/stock/getInventoryByPid?${new URLSearchParams({ pid })}`);
    return { totals: inventoryByPidTotals(data), byVid: variantStockByVid(data) };
  }

  async listProducts(
    pageNum = 1,
    pageSize = 100,
    opts: CJListOptions & ProductFilter = {},
  ): Promise<CJItem[]> {
    const q = new URLSearchParams({ pageNum: String(pageNum), pageSize: String(pageSize) });
    if (opts.productNameEn) q.set("productNameEn", opts.productNameEn);
    if (opts.countryCode) q.set("countryCode", opts.countryCode.toUpperCase());
    if (opts.minInventory !== undefined) q.set("startInventory", String(opts.minInventory));
    const data = (await this.get(`/product/list?${q}`)) as
      { list?: unknown } | unknown[] | undefined;
    const raw = Array.isArray(data) ? data : ((data as { list?: unknown })?.list ?? []);
    return z.array(CJItem).parse(raw);
  }

  /**
   * How many CJ products have stock in one warehouse country (CJ's `total` for the filtered
   * list; one request). Used by the warehouse survey. Falls back to the page length.
   */
  async countProducts(countryCode: string, minInventory = 1): Promise<number> {
    const q = new URLSearchParams({
      pageNum: "1",
      pageSize: "10",
      countryCode: countryCode.toUpperCase(),
      startInventory: String(minInventory),
    });
    const data = (await this.get(`/product/list?${q}`)) as
      { total?: unknown; list?: unknown } | unknown[] | undefined;
    if (Array.isArray(data)) return data.length;
    const total = Number((data as { total?: unknown } | undefined)?.total);
    if (Number.isFinite(total) && total >= 0) return Math.floor(total);
    const list = (data as { list?: unknown } | undefined)?.list;
    return Array.isArray(list) ? list.length : 0;
  }

  /**
   * One page of the account's "Added Products" (CJ: My Product List, GET /product/myProduct/query),
   * shaped like catalog items. That endpoint has no category, so categoryId is looked up later.
   */
  async myProducts(pageNum = 1, pageSize = 100): Promise<CJItem[]> {
    const q = new URLSearchParams({ pageNum: String(pageNum), pageSize: String(pageSize) });
    const data = (await this.get(`/product/myProduct/query?${q}`)) as
      { content?: unknown; list?: unknown } | unknown[] | undefined;
    const raw = Array.isArray(data)
      ? data
      : ((data as { content?: unknown; list?: unknown })?.content ??
        (data as { list?: unknown })?.list ??
        []);
    return z
      .array(MyProduct)
      .parse(raw)
      .map((p) => ({
        pid: p.productId,
        productSku: p.sku ?? undefined,
        productNameEn: p.nameEn ?? p.productName ?? undefined,
        productImage: p.bigImage ?? undefined,
        sellPrice: p.sellPrice ?? undefined,
      }));
  }

  /** Every page of "Added Products", one request per second (CJ's limit). */
  async *allMyProducts(pageSize = 100, maxPages = 20, delayMs = 1100): AsyncGenerator<CJItem[]> {
    for (let page = 1; page <= maxPages; page++) {
      if (page > 1) await new Promise((r) => setTimeout(r, delayMs));
      const items = await this.myProducts(page, pageSize);
      if (items.length) yield items;
      if (items.length < pageSize) return;
    }
  }

  /** A product's CJ category id from /product/query, or null when unknown. */
  async categoryIdByPid(pid: string): Promise<string | null> {
    const data = (await this.get(`/product/query?${new URLSearchParams({ pid })}`)) as
      { categoryId?: unknown } | undefined;
    return typeof data?.categoryId === "string" ? data.categoryId : null;
  }

  /** CJ's category tree (top level such as "Women's Clothing", then two sub-levels). */
  async getCategories(): Promise<CJCategoryTree> {
    const r = await fetch(`${this.baseUrl}/product/getCategory`, {
      headers: { "CJ-Access-Token": await this.accessToken() },
    });
    if (!r.ok) throw new Error(`CJ_HTTP_${r.status}`);
    const body = (await r.json()) as { result?: boolean; message?: string; data?: unknown };
    if (body.result === false) throw new Error(`CJ_API_ERROR: ${body.message ?? "unknown"}`);
    return Array.isArray(body.data) ? (body.data as CJCategoryTree) : [];
  }

  /**
   * Walk every page until a short page or the page cap is reached, pausing
   * between requests to respect CJ's limit of one request per second.
   */
  async *allProducts(
    pageSize = 100,
    maxPages = 50,
    delayMs = 1100,
    opts: CJListOptions = {},
  ): AsyncGenerator<CJItem[]> {
    for (let page = 1; page <= maxPages; page++) {
      if (page > 1) await new Promise((r) => setTimeout(r, delayMs));
      const items = await this.listProducts(page, pageSize, opts);
      if (items.length) yield items;
      if (items.length < pageSize) return;
    }
  }
}
export {
  cjTokenProvider,
  cjConfigured,
  dbTokenStore,
  type CJTokenOptions,
  type CJTokenStore,
} from "./token.js";
export * from "./variants.js";
