import { readFile } from "node:fs/promises";
import { db, ProductStatus } from "@chambelli/database";
import { carouselMaxPrice } from "@chambelli/feeds";
import { cleanSupplierNotes } from "@chambelli/cj";
import { liveSale } from "@chambelli/pricing";
import { MARKET_LANG, translated, type ProductLang } from "./translations.js";

/**
 * chambelli.com catalog: every live carousel product for one market, sorted into departments.
 * Departments come from config/departments.json. Help: docs/CHAMBELLI-COM.md
 */

export interface Department {
  slug: string;
  name: string;
  sites: string[];
  categories: string[];
  /** Whole words or phrases; a product whose title contains one goes here before anything else. */
  keywords?: string[];
  /**
   * Like keywords, but only for one market, e.g. { "DE": ["power bank"] } sorts Germany (chambelli.com/eu)
   * products without moving anything in the US, UK or Canada shops. Help: docs/CHAMBELLI-COM.md
   */
  marketKeywords?: Record<string, string[]>;
}
export interface DepartmentMap {
  fallback: string;
  departments: Department[];
}

/** chambelli.com path → Chambelli market, currency and the path of its product pages. */
export const CATALOG_MARKETS = {
  us: { market: "US", currency: "USD", productPath: "us" },
  uk: { market: "UK", currency: "GBP", productPath: "uk" },
  eu: { market: "DE", currency: "EUR", productPath: "de" },
  ca: { market: "CA", currency: "CAD", productPath: "ca" },
  // Dec 2026 chapters (docs/MX-AU.md): empty until their products are approved.
  mx: { market: "MX", currency: "MXN", productPath: "mx" },
  au: { market: "AU", currency: "AUD", productPath: "au" },
  // Malaysia and Indonesia, from CJ's China warehouse (docs/MY-ID.md).
  my: { market: "MY", currency: "MYR", productPath: "my" },
  id: { market: "ID", currency: "IDR", productPath: "id" },
  // Brazil, also from CJ's China warehouse (docs/BR.md).
  br: { market: "BR", currency: "BRL", productPath: "br" },
  // Saudi Arabia and the UAE, from Zambeel (docs/SA-AE.md).
  sa: { market: "SA", currency: "SAR", productPath: "sa" },
  ae: { market: "AE", currency: "AED", productPath: "ae" },
  // Pakistan, from Zambeel (docs/PK.md).
  pk: { market: "PK", currency: "PKR", productPath: "pk" },
} as const;
export type CatalogMarketKey = keyof typeof CATALOG_MARKETS;

export interface CatalogProduct {
  id: string;
  slug: string;
  title: string;
  imageUrl: string | null;
  price: number;
  compareAtPrice: number | null;
  currency: string;
  department: string;
  /** The carousel site the product is sold through (passed to the product page as ?site=). */
  site: string;
  /** Arabic (Saudi Arabia, UAE) or Urdu (Pakistan) name, when it has one (apps/api/src/translations.ts). */
  titles?: Partial<Record<ProductLang, string>>;
}

export interface Catalog {
  market: CatalogMarketKey;
  currency: string;
  productPath: string;
  departments: Array<{ slug: string; name: string; count: number }>;
  products: CatalogProduct[];
  /** The store sale running now (US only), for a banner; null when there is none. */
  sale: { name: string; endsAt: string } | null;
  updatedAt: string;
}

/** Department that holds the sale products while a store sale runs (listed first). */
export const SALE_DEPARTMENT = { slug: "christmas-sale", name: "🎄 Christmas Sale" } as const;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const keywordRe = new Map<string, RegExp>();
function titleHasKeyword(title: string, keywords: string[]): boolean {
  return keywords.some((k) => {
    let re = keywordRe.get(k);
    if (!re) {
      re = new RegExp(`\\b${escapeRe(k.trim()).replace(/\s+/g, "\\s+")}\\b`, "i");
      keywordRe.set(k, re);
    }
    return re.test(title);
  });
}

/**
 * Department for one product: a department keyword in its title decides first, then a keyword for
 * this market (marketKeywords); then the first listed site it is live on; if none of its sites is
 * listed (mixed sites such as coupondepots), its CJ category decides; else fallback.
 */
export function resolveDepartment(
  siteSlugs: string[],
  category: string,
  map: DepartmentMap,
  title = "",
  market = "",
): string {
  if (title) {
    for (const d of map.departments)
      if (d.keywords?.length && titleHasKeyword(title, d.keywords)) return d.slug;
    for (const d of map.departments) {
      const words = market ? d.marketKeywords?.[market] : undefined;
      if (words?.length && titleHasKeyword(title, words)) return d.slug;
    }
  }
  for (const d of map.departments) if (siteSlugs.some((s) => d.sites.includes(s))) return d.slug;
  const cat = category.trim().toLowerCase();
  for (const d of map.departments)
    if (d.categories.some((c) => c.toLowerCase() === cat)) return d.slug;
  return map.fallback;
}

const MAP_URL = new URL("../../../config/departments.json", import.meta.url);
let mapCache: DepartmentMap | null = null;
export async function loadDepartmentMap(): Promise<DepartmentMap> {
  if (mapCache) return mapCache;
  const raw = JSON.parse(await readFile(MAP_URL, "utf8")) as DepartmentMap;
  mapCache = { fallback: raw.fallback, departments: raw.departments };
  return mapCache;
}

/**
 * Catalog cache. Building a market's catalog is a big database query (about 20 s on the VM), so a
 * shopper must never wait for it:
 *  - a copy younger than CACHE_MS is served as it is;
 *  - an older copy is still served straight away, and a fresh one is built in the background;
 *  - only one build per market runs at a time (every caller shares it);
 *  - startCatalogWarmer() builds all markets at startup and every CACHE_MS, so copies stay fresh.
 * Help: docs/CHAMBELLI-COM.md
 */
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<CatalogMarketKey, { at: number; data: Catalog }>();
const building = new Map<CatalogMarketKey, Promise<Catalog>>();

export async function getCatalog(key: CatalogMarketKey): Promise<Catalog> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  if (hit) {
    // Stale: answer now, refresh behind the scenes. A failed refresh keeps the old copy.
    refreshCatalog(key).catch((err) => console.error(`catalog ${key}: refresh failed`, err));
    return hit.data;
  }
  return refreshCatalog(key);
}

/** The site a product is listed under in the catalog copy in memory (never builds one); null when not there. */
export function cachedCatalogSite(market: string, slug: string): string | null {
  for (const [key, { data }] of cache)
    if (CATALOG_MARKETS[key].market === market)
      return data.products.find((p) => p.slug === slug)?.site ?? null;
  return null;
}

/** Build a market's catalog now, sharing any build already running for it. */
export function refreshCatalog(key: CatalogMarketKey): Promise<Catalog> {
  const running = building.get(key);
  if (running) return running;
  const p = buildCatalog(key).finally(() => building.delete(key));
  building.set(key, p);
  return p;
}

/** Build every market's catalog (one after another, to keep the database load low). */
export async function warmCatalogs(): Promise<void> {
  for (const key of Object.keys(CATALOG_MARKETS) as CatalogMarketKey[]) {
    try {
      await refreshCatalog(key);
    } catch (err) {
      console.error(`catalog ${key}: warm-up failed`, err);
    }
  }
}

/** Warm every market now and then every CACHE_MS. Returns a function that stops it. */
export function startCatalogWarmer(intervalMs = CACHE_MS): () => void {
  void warmCatalogs();
  const timer = setInterval(() => void warmCatalogs(), intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

async function buildCatalog(key: CatalogMarketKey): Promise<Catalog> {
  const m = CATALOG_MARKETS[key];
  const map = await loadDepartmentMap();
  const now = new Date();
  const sale = m.market === "US" ? await liveSale(now) : null;
  const variantWhere = {
    active: true,
    quantity: { gt: 0 },
    currency: m.currency,
    price: { lte: carouselMaxPrice(m.currency) },
  };
  const rows = await db.productAssignment.findMany({
    where: {
      active: true,
      website: { active: true, market: m.market },
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      ],
      product: { status: ProductStatus.ACTIVE, variants: { some: variantWhere } },
    },
    include: {
      website: { select: { slug: true } },
      product: {
        include: {
          variants: { where: variantWhere, orderBy: { price: "asc" }, take: 1 },
          score: { select: { finalScore: true } },
        },
      },
    },
    orderBy: [{ priority: "desc" }],
  });

  // One entry per product, remembering every site it is live on in this market.
  const byId = new Map<
    string,
    { product: (typeof rows)[number]["product"]; sites: string[]; score: number }
  >();
  for (const r of rows) {
    const seen = byId.get(r.productId);
    if (seen) {
      if (!seen.sites.includes(r.website.slug)) seen.sites.push(r.website.slug);
      continue;
    }
    byId.set(r.productId, {
      product: r.product,
      sites: [r.website.slug],
      score: Number(r.product.score?.finalScore ?? 0),
    });
  }

  const products: CatalogProduct[] = [];
  for (const { product, sites, score } of [...byId.values()].sort((a, b) => b.score - a.score)) {
    const v = product.variants[0];
    if (!v) continue;
    const regularDepartment = resolveDepartment(
      sites,
      product.category,
      map,
      product.title,
      m.market,
    );
    // Store sale (Christmas 2026, US only): sale products show in their own department while the
    // sale runs, and go back to their usual one when it ends. Help: docs/CHRISTMAS-SALE.md
    const onSale = !!v.compareAtPrice && Number(v.compareAtPrice) > Number(v.price);
    const department = sale && onSale ? SALE_DEPARTMENT.slug : regularDepartment;
    // Link through a site whose department matches, so the product page shows the right store.
    const dept = map.departments.find((d) => d.slug === regularDepartment);
    const site = sites.find((s) => dept?.sites.includes(s)) ?? sites[0]!;
    const lang = MARKET_LANG[m.market];
    const local = lang ? translated(product.translations, lang) : null;
    products.push({
      id: product.id,
      slug: product.slug,
      title: cleanSupplierNotes(product.title),
      imageUrl: product.imageUrl,
      price: Number(v.price),
      compareAtPrice: v.compareAtPrice ? Number(v.compareAtPrice) : null,
      currency: v.currency,
      department,
      site,
      ...(lang && local?.title ? { titles: { [lang]: local.title } } : {}),
    });
  }

  const counts = new Map<string, number>();
  for (const p of products) counts.set(p.department, (counts.get(p.department) ?? 0) + 1);
  const data: Catalog = {
    market: key,
    currency: m.currency,
    productPath: m.productPath,
    departments: [
      ...(counts.get(SALE_DEPARTMENT.slug)
        ? [{ ...SALE_DEPARTMENT, count: counts.get(SALE_DEPARTMENT.slug)! }]
        : []),
      ...map.departments.map((d) => ({
        slug: d.slug,
        name: d.name,
        count: counts.get(d.slug) ?? 0,
      })),
    ],
    sale: sale ? { name: sale.name, endsAt: sale.endsAt.toISOString() } : null,
    products,
    updatedAt: new Date().toISOString(),
  };
  cache.set(key, { at: Date.now(), data });
  return data;
}

/** For tests: forget cached catalogs and the department map. */
export function clearCatalogCache() {
  cache.clear();
  building.clear();
  mapCache = null;
}
