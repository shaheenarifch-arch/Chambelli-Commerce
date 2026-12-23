import cron from "node-cron";
import { readFile } from "node:fs/promises";
import { db, SupplierType, ProductStatus, Prisma } from "@chambelli/database";
import {
  CJConnector,
  syncUsVariants,
  isDiscontinued,
  parseCJPrice,
  topCategoryIndex,
  normalizeCategory,
  titleFitsSite,
  applyOnlyOnSite,
  type CJItem,
  type SiteMap,
} from "@chambelli/cj";
import { syncCanada } from "./canada.js";
import { syncUk } from "./uk.js";
import { syncDe } from "./de.js";
import { syncChapter } from "./chapters.js";
import { syncZambeel } from "./zambeel.js";
import { translateProducts } from "./translate.js";
import { syncOptions } from "./options.js";
import { syncSizeCharts } from "./sizecharts.js";
import { surveyDue, surveyWarehouses } from "./survey.js";
import {
  applySale,
  runSales,
  applyUsShare,
  CHAPTER_LIST,
  CHAPTER_CURRENCIES,
  chapterFor,
} from "@chambelli/pricing";
import { checkAmazonListings, pushAmazonPrices, syncAmazonOrders } from "./amazon.js";
import { cjClient, cjReady, renewCjToken } from "./cj.js";
import { runOrderEmails } from "./shipments.js";
import {
  ADDED_TAG,
  publishAddedProducts,
  draftAddedForAmazon,
  usSitePrice,
} from "./autopublish.js";

const PAGE_SIZE = 100;
const MAX_PAGES = Number(process.env.CJ_SYNC_MAX_PAGES ?? 50);
// US-warehouse pass: only these products can go live on US site carousels. Help: docs/CJ-SITE-MAP.md
const US_MAX_PAGES = Number(process.env.CJ_SYNC_US_MAX_PAGES ?? 30);
export const US_TAG = "us";
let running = false;
/** Failed stock lookup: 0 when CJ discontinued the product, null (keep what we have) otherwise. */
const goneOrUnknown = (e: unknown) => (isDiscontinued(e) ? 0 : null);

// Which CJ categories feed which website. Help: docs/CJ-SITE-MAP.md
const SITE_MAP_URL = new URL("../../../config/cj-site-map.json", import.meta.url);
// Site links are drafts: products stay DRAFT (hidden from carousels) until approved.
const SITE_PLACEMENT = "article-footer";

async function loadSiteMap(): Promise<SiteMap | null> {
  try {
    return applyOnlyOnSite(
      JSON.parse(await readFile(process.env.CJ_SITE_MAP_PATH ?? SITE_MAP_URL, "utf8")),
    );
  } catch (e) {
    console.warn("CJ site map not loaded:", e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * Make sure every mapped site has a Website row, then link up to productsPerSite (50)
 * products from its CJ categories that pass its title rules. Existing links are kept;
 * nothing is activated. Sites below minProductsPerSite (30) are logged.
 */
/**
 * Re-checks CJ US-warehouse stock for products live on website carousels, so a sold-out
 * product drops off the carousel by itself (and comes back when CJ restocks). US products are
 * also brought in line with CJ's sizes/colours and prices here (syncUsVariants): products still
 * on the old single "Ships from US" option get their real options on the first run.
 */
async function refreshSiteStock(cj: CJConnector) {
  const raw = process.env.SITE_US_SHIPPING_COST;
  const envShipping = raw !== undefined && raw !== "" && Number(raw) >= 0 ? Number(raw) : null;
  const products = await db.product.findMany({
    where: {
      status: { not: ProductStatus.DRAFT },
      variants: { some: { currency: "USD", warehouse: "US", active: true } },
    },
    include: {
      supplierProducts: { where: { country: null }, take: 1 },
      variants: { where: { currency: "USD", warehouse: "US", active: true } },
    },
  });
  let changed = 0;
  let calls = 0;
  for (const p of products) {
    const sp = p.supplierProducts[0];
    if (!sp) continue;
    const cost = Number(sp.supplierPrice);
    const shipping = envShipping ?? Number(p.variants[0]?.shippingCost ?? 0);
    if (calls++ > 0) await new Promise((r) => setTimeout(r, 1100)); // one CJ request per second
    let stock: number;
    try {
      stock = await syncUsVariants(
        cj,
        {
          productId: p.id,
          productSku: p.sku,
          pid: sp.supplierProductId,
          fallbackCost: cost,
          shipping,
        },
        (c) => usSitePrice(c, shipping),
      );
    } catch (e) {
      if (!isDiscontinued(e)) continue; // CJ unreachable for this product: keep what we have
      // CJ no longer sells it: no stock in any market, so it leaves every carousel and shop.
      // Still re-checked daily, so it comes back if CJ lists it again.
      await db.productVariant.updateMany({ where: { productId: p.id }, data: { quantity: 0 } });
      await db.product.update({
        where: { id: p.id },
        data: { status: ProductStatus.OUT_OF_STOCK },
      });
      console.log(`Discontinued by CJ, taken off sale: ${p.sku}`);
      changed++;
      continue;
    }
    // The sync just wrote regular prices: put the Christmas sale price straight back on, so a
    // sale product never shows its full price. Help: docs/CHRISTMAS-SALE.md
    await applySale([p.id]).catch((e) => console.error("Sale price re-apply failed", p.id, e));
    const wasInStock = p.variants.some((v) => v.quantity > 0);
    if (stock > 0 === wasInStock && p.variants.every((v) => v.supplierVariantId)) continue;
    // Keep the product on UK/Germany/Mexico/Australia carousels if it still has stock there.
    const otherStock =
      stock > 0
        ? 0
        : await db.productVariant.count({
            where: {
              productId: p.id,
              currency: { in: ["GBP", "EUR", ...CHAPTER_CURRENCIES] },
              active: true,
              quantity: { gt: 0 },
            },
          });
    await db.product.update({
      where: { id: p.id },
      data: {
        status: stock > 0 || otherStock > 0 ? ProductStatus.ACTIVE : ProductStatus.OUT_OF_STOCK,
      },
    });
    changed++;
  }
  console.log(
    `Website carousel stock (US sizes/colours): ${products.length} checked, ${changed} changed`,
  );

  // UK sites: GBP variants follow CJ UK-warehouse stock. Only the variant changes, because the
  // product's status is shared with US sites; a zero-stock variant drops off UK carousels.
  const ukVariants = await db.productVariant.findMany({
    // Products with colours/sizes get their stock from the options sync (options.ts).
    where: {
      sku: { endsWith: "-UK" },
      warehouse: "GB",
      currency: "GBP",
      product: { hasOptions: false },
    },
    include: { product: { include: { supplierProducts: { where: { country: "GB" }, take: 1 } } } },
  });
  let ukChanged = 0;
  for (const v of ukVariants) {
    const sp = v.product.supplierProducts[0];
    if (!sp || v.product.status === ProductStatus.DRAFT) continue;
    await new Promise((r) => setTimeout(r, 1100));
    const stock = await cj.warehouseStock(sp.supplierProductId, "GB").catch(goneOrUnknown);
    if (stock === null || stock === v.quantity) continue;
    await db.productVariant.update({ where: { id: v.id }, data: { quantity: stock } });
    ukChanged++;
  }
  if (ukVariants.length)
    console.log(`UK carousel stock: ${ukVariants.length} checked, ${ukChanged} changed`);

  // Germany sites (docs/DE.md): EUR variants follow CJ German-warehouse stock, same as the UK.
  const deVariants = await db.productVariant.findMany({
    // Products with colours/sizes get their stock from the options sync (options.ts).
    where: {
      sku: { endsWith: "-DE" },
      warehouse: "DE",
      currency: "EUR",
      product: { hasOptions: false },
    },
    include: { product: { include: { supplierProducts: { where: { country: "DE" }, take: 1 } } } },
  });
  let deChanged = 0;
  for (const v of deVariants) {
    const sp = v.product.supplierProducts[0];
    if (!sp || v.product.status === ProductStatus.DRAFT) continue;
    await new Promise((r) => setTimeout(r, 1100));
    const stock = await cj.warehouseStock(sp.supplierProductId, "DE").catch(goneOrUnknown);
    if (stock === null || stock === v.quantity) continue;
    await db.productVariant.update({ where: { id: v.id }, data: { quantity: stock } });
    deChanged++;
  }
  if (deVariants.length)
    console.log(`Germany carousel stock: ${deVariants.length} checked, ${deChanged} changed`);

  // Mexico and Australia chapters (docs/MX-AU.md): MXN/AUD variants follow CJ stock in that
  // country's warehouse, same as Germany.
  for (const ch of CHAPTER_LIST) {
    const chVariants = await db.productVariant.findMany({
      where: {
        sku: { endsWith: `-${ch.market}` },
        warehouse: ch.country,
        currency: ch.currency,
        product: { hasOptions: false },
      },
      include: {
        product: { include: { supplierProducts: { where: { country: ch.country }, take: 1 } } },
      },
    });
    let chChanged = 0;
    for (const v of chVariants) {
      const sp = v.product.supplierProducts[0];
      if (!sp || v.product.status === ProductStatus.DRAFT) continue;
      await new Promise((r) => setTimeout(r, 1100));
      const stock = await cj.warehouseStock(sp.supplierProductId, ch.country).catch(goneOrUnknown);
      if (stock === null || stock === v.quantity) continue;
      await db.productVariant.update({ where: { id: v.id }, data: { quantity: stock } });
      chChanged++;
    }
    if (chVariants.length)
      console.log(`${ch.name} carousel stock: ${chVariants.length} checked, ${chChanged} changed`);
  }
}

/**
 * onlyOnSite rule (e.g. all shorts go to shopdress.us): links every US-warehouse CJ product
 * whose title has the word to that site as a draft, and takes it off every other site's
 * carousel. Products without US-warehouse stock are never linked. Help: docs/CJ-SITE-MAP.md
 */
async function routeOnlyOnSite(map: SiteMap) {
  for (const [word, slug] of Object.entries(map.onlyOnSite ?? {})) {
    const target = await db.website.findUnique({ where: { slug } });
    if (!target) continue;
    const products = await db.product.findMany({
      where: {
        supplierType: SupplierType.CJ,
        tags: { has: US_TAG },
        title: { contains: word, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (!products.length) continue;
    const ids = products.map((p) => p.id);
    const linked = await db.productAssignment.createMany({
      data: ids.map((productId) => ({
        productId,
        websiteId: target.id,
        placement: SITE_PLACEMENT,
      })),
      skipDuplicates: true,
    });
    const removed = await db.productAssignment.updateMany({
      where: {
        productId: { in: ids },
        placement: SITE_PLACEMENT,
        websiteId: { not: target.id },
        active: true,
      },
      data: { active: false },
    });
    console.log(
      `"${word}" only on ${target.domain}: linked ${linked.count} new, removed from other sites ${removed.count}`,
    );
  }
}

async function linkSites(map: SiteMap) {
  for (const s of map.sites) {
    // UK sites sell CJ UK-warehouse stock in GBP (UK chapter, docs/UK.md), Germany sites CJ
    // German-warehouse stock in EUR (docs/DE.md), Mexico/Australia sources their own country's
    // stock in MXN/AUD (docs/MX-AU.md); the rest US/USD.
    const chapter = chapterFor(s.market);
    // Canada departments (chambelli.com/ca, Dec 9, 2026) sell the Canada sync's stock (tag
    // "canada", already priced in CAD by canada.ts), like the Mexico/Australia sources.
    const canada = s.market === "CA";
    const market = s.market === "UK" || s.market === "DE" || chapter || canada ? s.market! : "US";
    const uk = market !== "US"; // a warehouse market of its own (UK, Germany, Canada, Mexico, ...)
    const marketTag = chapter ? chapter.tag : canada ? "canada" : market === "DE" ? "de" : "uk";
    const currency = chapter
      ? chapter.currency
      : canada
        ? "CAD"
        : market === "UK"
          ? "GBP"
          : market === "DE"
            ? "EUR"
            : "USD";
    // One bad site-map entry must not stop the linking of every site after it (Dec 2026: the
    // eu-… sources all used the domain chambelli.com, which is unique, so creating them failed and
    // every site later in the map went unlinked). Help: docs/CJ-SITE-MAP.md
    const site = await db.website
      .upsert({
        where: { slug: s.slug },
        update: { market, currency },
        create: {
          name: s.name,
          slug: s.slug,
          domain: s.domain,
          category: s.cjCategories[0] ?? "general",
          market,
          currency,
        },
      })
      .catch((e: unknown) => {
        console.error(
          `${s.slug}: could not create its website record, skipped (domain "${s.domain}" must be unique):`,
          e instanceof Error ? e.message : e,
        );
        return null;
      });
    if (!site) continue;
    // Take products whose title has one of this site's titleExclude words off its carousel, so a
    // word added to the site map also clears products linked before (e.g. a skincare fridge on
    // a car site). They show as "removed" on the hub. Help: docs/CJ-SITE-MAP.md
    if (s.titleExclude?.length) {
      const linked = await db.productAssignment.findMany({
        where: { websiteId: site.id, placement: SITE_PLACEMENT, active: true },
        select: { id: true, product: { select: { title: true } } },
      });
      const off = linked
        .filter((a) => !titleFitsSite(a.product.title, { titleExclude: s.titleExclude }))
        .map((a) => a.id);
      if (off.length) {
        await db.productAssignment.updateMany({
          where: { id: { in: off } },
          data: { active: false },
        });
        console.log(`${s.domain}: took ${off.length} products that don't fit off the carousel`);
      }
    }
    if (!uk) {
      // US sites: drop waiting links to products CJ has no US-warehouse stock for (they can
      // never go live). Live products, removed ones and your CJ "Added Products" are kept.
      const pruned = await db.productAssignment.deleteMany({
        where: {
          websiteId: site.id,
          placement: SITE_PLACEMENT,
          active: true,
          product: {
            status: { not: ProductStatus.ACTIVE },
            NOT: [{ tags: { has: US_TAG } }, { tags: { has: ADDED_TAG } }],
          },
        },
      });
      if (pruned.count)
        console.log(`${s.domain}: dropped ${pruned.count} products with no US stock`);
    } else if (market === "DE" || chapter || canada) {
      // Germany sites: drop links to products that are not from the German-warehouse sync
      // (e.g. UK products left over after buybeststore.com moved from UK to Germany). They can
      // never show here, because the carousel only shows prices in the site's own currency (EUR).
      const pruned = await db.productAssignment.deleteMany({
        where: {
          websiteId: site.id,
          placement: SITE_PLACEMENT,
          NOT: { product: { tags: { has: marketTag } } },
        },
      });
      if (pruned.count)
        console.log(`${s.domain}: dropped ${pruned.count} products not stocked in ${market}`);
    }
    // Removed products don't count, so a site refills to productsPerSite after a cleanup.
    const have = await db.productAssignment.count({
      where: { websiteId: site.id, placement: SITE_PLACEMENT, active: true },
    });
    let room = map.productsPerSite - have;
    if (room <= 0) continue;
    if (!uk) {
      // Most relevant first: products found by searching this site's own terms in CJ's US
      // warehouse (tag "site:<slug>", see syncSiteTerms). Help: docs/CJ-SITE-MAP.md
      const termHits = await db.product.findMany({
        where: {
          supplierType: SupplierType.CJ,
          AND: [{ tags: { has: siteTag(s.slug) } }, { tags: { has: US_TAG } }],
          // Added Products only go on shopdress.us / chambelli.com (autopublish.ts).
          NOT: { tags: { has: ADDED_TAG } },
          assignments: { none: { websiteId: site.id, placement: SITE_PLACEMENT } },
        },
        orderBy: { updatedAt: "desc" },
        take: room * 3,
        select: { id: true, title: true },
      });
      const picked = termHits
        .filter((p) => titleFitsSite(p.title, { titleExclude: s.titleExclude }))
        .slice(0, room);
      if (picked.length) {
        await db.productAssignment.createMany({
          data: picked.map((p) => ({
            productId: p.id,
            websiteId: site.id,
            placement: SITE_PLACEMENT,
          })),
          skipDuplicates: true,
        });
        console.log(`Linked ${picked.length} term-matched CJ products to ${s.domain} (drafts)`);
        room -= picked.length;
      }
      if (room <= 0) continue;
    }
    // Fetch extra so the titleMatch/titleExclude rules can still fill the room.
    const candidates = await db.product.findMany({
      where: {
        supplierType: SupplierType.CJ,
        // UK/Germany products come from their own sync (tag "uk"/"de"), which sets no CJ category.
        ...(uk
          ? { tags: { has: marketTag }, category: { in: [...s.cjCategories, "uncategorized"] } }
          : { category: { in: s.cjCategories }, tags: { has: US_TAG } }),
        assignments: { none: { websiteId: site.id, placement: SITE_PLACEMENT } },
        NOT: { tags: { has: ADDED_TAG } },
      },
      orderBy: { updatedAt: "desc" },
      take: s.titleMatch?.length || s.titleExclude?.length ? room * 20 : room,
      select: { id: true, title: true },
    });
    const products = candidates.filter((p) => titleFitsSite(p.title, s)).slice(0, room);
    const min = map.minProductsPerSite ?? 0;
    if (have + products.length < min)
      console.warn(
        `${s.domain}: only ${have + products.length} products, below the minimum of ${min}`,
      );
    if (!products.length) continue;
    await db.productAssignment.createMany({
      data: products.map((p) => ({
        productId: p.id,
        websiteId: site.id,
        placement: SITE_PLACEMENT,
      })),
      skipDuplicates: true,
    });
    console.log(`Linked ${products.length} CJ products to ${s.domain} (drafts)`);
  }
}

/** Tag on products found by searching a site's own terms (most relevant for that site). */
const siteTag = (slug: string) => `site:${slug}`;
const TERM_PAGE_SIZE = 50;

/**
 * Most-relevant sourcing for US sites that are short of products: searches each of the site's
 * `terms` in CJ's US warehouse (in-stock only) and keeps results whose title matches the site
 * (its titleMatch words, or the search term itself) and avoids its titleExclude words. Those
 * products get the "us" and "site:<slug>" tags, and linkSites offers them to that site first.
 * One CJ request per term, about one per second. Help: docs/CJ-SITE-MAP.md
 */
async function syncSiteTerms(
  cj: CJConnector,
  supplierId: string,
  index: Map<string, string>,
  map: SiteMap,
  errors: Array<{ pid: string; message: string }>,
) {
  for (const s of map.sites) {
    if (
      s.market === "UK" ||
      s.market === "DE" ||
      s.market === "CA" ||
      chapterFor(s.market) ||
      !s.terms?.length
    )
      continue;
    const site = await db.website.findUnique({ where: { slug: s.slug } });
    const have = site
      ? await db.productAssignment.count({
          where: { websiteId: site.id, placement: SITE_PLACEMENT, active: true },
        })
      : 0;
    const room = map.productsPerSite - have;
    if (room <= 0) continue;
    let found = 0;
    for (const term of s.terms) {
      if (found >= room * 2) break;
      await new Promise((r) => setTimeout(r, 1100)); // CJ allows about one request per second
      let items: CJItem[] = [];
      try {
        items = await cj.listProducts(1, TERM_PAGE_SIZE, {
          productNameEn: term,
          countryCode: "US",
          minInventory: 1,
        });
      } catch (e) {
        console.warn(
          `${s.domain}: CJ search "${term}" failed:`,
          e instanceof Error ? e.message : e,
        );
        continue;
      }
      for (const item of items) {
        const title = item.productNameEn ?? "";
        const relevant =
          titleFitsSite(title, s) ||
          (title.toLowerCase().includes(term.toLowerCase()) &&
            titleFitsSite(title, { titleExclude: s.titleExclude }));
        if (!relevant) continue;
        try {
          const product = await upsertItem(supplierId, item, categoryFor(item, index, map));
          const add = [US_TAG, siteTag(s.slug)].filter((t) => !product.tags.includes(t));
          if (add.length)
            await db.product.update({
              where: { id: product.id },
              data: { tags: { push: add } },
            });
          found++;
        } catch (e) {
          errors.push({ pid: item.pid, message: e instanceof Error ? e.message : "unknown" });
        }
      }
    }
    console.log(`${s.domain}: ${found} relevant US-stock products found from its search terms`);
  }
}

/** CJ top-level category name for an item, spelled as in the site map when it matches. */
function categoryFor(item: CJItem, index: Map<string, string>, map: SiteMap | null): string {
  const top = item.categoryId ? index.get(item.categoryId) : undefined;
  if (!top) return "uncategorized";
  const mapped = map?.sites
    .flatMap((s) => s.cjCategories)
    .find((c) => normalizeCategory(c) === normalizeCategory(top));
  return mapped ?? top;
}

async function upsertItem(supplierId: string, item: CJItem, category: string) {
  const sku = item.productSku ?? item.pid;
  const price = parseCJPrice(item.sellPrice ?? undefined);
  const raw = item as unknown as Prisma.InputJsonValue;
  const product = await db.product.upsert({
    where: { sku },
    create: {
      sku,
      slug: `cj-${item.pid}`,
      title: item.productNameEn ?? sku,
      imageUrl: item.productImage,
      category,
      tags: [],
      supplierType: SupplierType.CJ,
      status: ProductStatus.DRAFT,
    },
    update: { title: item.productNameEn ?? sku, imageUrl: item.productImage, category },
  });
  await db.supplierProduct.upsert({
    where: { supplierId_supplierProductId: { supplierId, supplierProductId: item.pid } },
    create: {
      supplierId,
      productId: product.id,
      supplierProductId: item.pid,
      supplierSku: sku,
      supplierPrice: price,
      raw,
      lastSyncAt: new Date(),
    },
    update: { supplierPrice: price, raw, lastSyncAt: new Date() },
  });
  return product;
}

// Tag on products Shaheen added himself in CJ (the dashboard's "Added Products" page).
export { ADDED_TAG };

/**
 * Pulls every product on the CJ "Added Products" page into Chambelli as a DRAFT tagged
 * cj-added, with its real CJ category so the site map can place it. Returns the count saved.
 */
async function syncAddedProducts(
  cj: CJConnector,
  supplierId: string,
  index: Map<string, string>,
  map: SiteMap | null,
  errors: Array<{ pid: string; message: string }>,
): Promise<number> {
  let saved = 0;
  for await (const page of cj.allMyProducts()) {
    for (const item of page) {
      try {
        await new Promise((r) => setTimeout(r, 1100)); // one CJ request per second
        const categoryId = await cj.categoryIdByPid(item.pid).catch(() => null);
        const full = categoryId ? { ...item, categoryId } : item;
        const product = await upsertItem(supplierId, full, categoryFor(full, index, map));
        if (!product.tags.includes(ADDED_TAG))
          await db.product.update({
            where: { id: product.id },
            data: { tags: { push: ADDED_TAG } },
          });
        saved++;
      } catch (e) {
        errors.push({ pid: item.pid, message: e instanceof Error ? e.message : "unknown" });
      }
    }
  }
  console.log(`CJ Added Products: ${saved} saved to Chambelli`);
  return saved;
}

/**
 * One CJ job at a time: CJ allows about one request per second, so the main sync and the
 * country-chapter run wait for each other instead of overlapping (Dec 9, 2026).
 */
let cjQueue: Promise<unknown> = Promise.resolve();
function cjTurn<T>(fn: () => Promise<T>): Promise<T> {
  const next = cjQueue.then(fn, fn);
  cjQueue = next.catch(() => undefined);
  return next;
}

export function sync() {
  return cjTurn(syncMain);
}

/** Job types of the country-chapter run (syncChapters). */
const CHAPTER_JOB_TYPES = ["CJ_PRODUCTS_CA", ...CHAPTER_LIST.map((c) => `CJ_PRODUCTS_${c.market}`)];

/**
 * Country chapters (Canada, Mexico, Australia, Malaysia, Indonesia), in their own daily run.
 * Until Dec 9, 2026 they ran inside the main sync, which used up CJ's daily API points first
 * ("Insufficient API points"), so these shops never got products. Each chapter only runs when
 * its CJ_SYNC_* setting is true. New products arrive as drafts for approval. Help: docs/MX-AU.md
 */
export function syncChapters() {
  return cjTurn(async () => {
    if (!cjReady()) {
      console.log("Chapter sync skipped: CJ credentials not configured");
      return;
    }
    const cj = cjClient();
    if (process.env.CJ_SYNC_CANADA === "true") {
      try {
        await syncCanada(cj);
      } catch (e) {
        console.error("Canada chapter pass failed", e);
      }
      await new Promise((r) => setTimeout(r, 1100));
    }
    for (const ch of CHAPTER_LIST) {
      if (process.env[`CJ_SYNC_${ch.market}`] !== "true") continue;
      try {
        const chMap = await loadSiteMap();
        await syncChapter(cj, ch, chMap);
        // Link what the pass just found now, not at the next daily run.
        if (chMap) await linkSites(chMap);
      } catch (e) {
        console.error(`${ch.name} chapter pass failed`, e);
      }
      await new Promise((r) => setTimeout(r, 1100));
    }
    await checkSales();
  });
}

async function syncMain() {
  if (!cjReady()) {
    console.log("CJ sync skipped: credentials not configured");
    return;
  }
  if (running) {
    console.log("CJ sync skipped: previous run still in progress");
    return;
  }
  running = true;
  const supplier = await db.supplier.upsert({
    where: { slug: "cj" },
    update: { active: true },
    create: { name: "CJ Dropshipping", slug: "cj", type: SupplierType.CJ },
  });
  const job = await db.syncJob.create({
    data: { supplierId: supplier.id, type: "CJ_PRODUCTS", status: "RUNNING" },
  });
  let processed = 0;
  const errors: Array<{ pid: string; message: string }> = [];
  try {
    const cj = cjClient();
    const map = await loadSiteMap();
    let index = new Map<string, string>();
    try {
      index = topCategoryIndex(await cj.getCategories());
    } catch (e) {
      console.warn("CJ categories not loaded:", e instanceof Error ? e.message : e);
    }
    // Weekly: which countries CJ holds stock in (dashboard "CJ stock by country"). First in the
    // run so it never overlaps other CJ calls. Help: docs/COUNTRIES.md
    try {
      if (await surveyDue()) await surveyWarehouses(cj);
    } catch (e) {
      console.error("CJ warehouse survey failed", e);
    }
    await new Promise((r) => setTimeout(r, 1100)); // CJ allows about one request per second
    // Shaheen's hand-picked CJ "Added Products" come in first. Help: docs/CJ-SITE-MAP.md
    try {
      processed += await syncAddedProducts(cj, supplier.id, index, map, errors);
    } catch (e) {
      console.error("CJ Added Products sync failed", e);
    }
    // Country chapters (Canada, Mexico, Australia, Malaysia, Indonesia) have their own daily run,
    // syncChapters() below, so this pass never uses up their CJ API points (Dec 9, 2026).
    await new Promise((r) => setTimeout(r, 1100));
    for await (const page of cj.allProducts(PAGE_SIZE, MAX_PAGES)) {
      for (const item of page) {
        try {
          await upsertItem(supplier.id, item, categoryFor(item, index, map));
          processed++;
        } catch (e) {
          errors.push({ pid: item.pid, message: e instanceof Error ? e.message : "unknown" });
        }
      }
    }
    // US-warehouse pass: products with CJ US stock get the "us" tag, which US carousels need.
    await new Promise((r) => setTimeout(r, 1100));
    let usSaved = 0;
    try {
      for await (const page of cj.allProducts(PAGE_SIZE, US_MAX_PAGES, 1100, {
        countryCode: "US",
        minInventory: 1,
      })) {
        for (const item of page) {
          try {
            const product = await upsertItem(supplier.id, item, categoryFor(item, index, map));
            if (!product.tags.includes(US_TAG))
              await db.product.update({
                where: { id: product.id },
                data: { tags: { push: US_TAG } },
              });
            usSaved++;
          } catch (e) {
            errors.push({ pid: item.pid, message: e instanceof Error ? e.message : "unknown" });
          }
        }
      }
    } catch (e) {
      console.error("CJ US-warehouse sync failed", e);
    }
    processed += usSaved;
    console.log(`CJ US warehouse: ${usSaved} products tagged "${US_TAG}"`);
    await db.syncJob.update({
      where: { id: job.id },
      data: {
        status: errors.length ? "COMPLETED_WITH_ERRORS" : "COMPLETED",
        processed,
        failures: errors.length,
        details: errors.length ? { errors: errors.slice(0, 100) } : undefined,
        completedAt: new Date(),
      },
    });
    console.log(`CJ sync finished: ${processed} products, ${errors.length} failures`);
    if (map) {
      try {
        await syncSiteTerms(cj, supplier.id, index, map, errors);
      } catch (e) {
        console.error("CJ site-term sourcing failed", e);
      }
      try {
        await linkSites(map);
      } catch (e) {
        console.error("Linking CJ products to sites failed", e);
      }
      try {
        await routeOnlyOnSite(map);
      } catch (e) {
        console.error("onlyOnSite routing failed", e);
      }
      try {
        await publishAddedProducts(cj, map);
      } catch (e) {
        console.error("Publishing CJ Added Products failed", e);
      }
      try {
        await refreshSiteStock(cj);
      } catch (e) {
        console.error("Refreshing website carousel stock failed", e);
      }
    }
    // UK and Germany chapters run before size charts and Amazon drafts (Dec 2026): CJ gives
    // a daily allowance of API points, and when these ran last the UK pass failed with
    // "Insufficient API points" and the Germany pass with HTTP 429, so those shops got no new stock.
    // (Canada moved to syncChapters(), Dec 9, 2026.)
    // UK chapter: GB-warehouse stock priced in GBP, only when CJ_SYNC_UK=true. Help: docs/UK.md
    if (process.env.CJ_SYNC_UK === "true") {
      const ukMap = await loadSiteMap();
      await syncUk(cj, ukMap);
      // Link what the UK pass just found now, not at the next daily run.
      if (ukMap) {
        try {
          await linkSites(ukMap);
        } catch (e) {
          console.error("Linking UK products to sites failed", e);
        }
      }
    }
    // Germany chapter: DE-warehouse stock priced in EUR, only when CJ_SYNC_DE=true. Help: docs/DE.md
    if (process.env.CJ_SYNC_DE === "true") {
      const deMap = await loadSiteMap();
      await syncDe(cj, deMap);
      // Link what the Germany pass just found now, not at the next daily run.
      if (deMap) {
        try {
          await linkSites(deMap);
        } catch (e) {
          console.error("Linking Germany products to sites failed", e);
        }
      }
    }
    // Size charts from CJ for products with several sizes (product pages and Amazon listings).
    // SIZE_CHARTS=false turns it off. Help: docs/VARIANTS.md ("Size charts")
    if (process.env.SIZE_CHARTS !== "false") {
      try {
        await syncSizeCharts(cj);
      } catch (e) {
        console.error("Size charts failed", e);
      }
    }
    // Love and Care (Amazon US): draft Added Products and shopdress/chambelli products not listed
    // yet (US-warehouse stock only). Help: docs/CJ-SITE-MAP.md
    try {
      await draftAddedForAmazon(cj);
    } catch (e) {
      console.error("Drafting Added Products for Amazon failed", e);
    }
    // Every CJ colour/size as its own variant in each market, last so it sees today's
    // prices and sites. Off unless CJ_SYNC_OPTIONS=true: it overlaps the US sizes/colours import
    // (syncUsVariants, PR #59) and running both lists US sizes twice. Help: docs/VARIANTS.md
    if (process.env.CJ_SYNC_OPTIONS === "true") {
      try {
        await syncOptions(cj);
      } catch (e) {
        console.error("Options sync failed", e);
      }
    }
  } catch (e) {
    await db.syncJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        processed,
        failures: errors.length + 1,
        details: { message: e instanceof Error ? e.message : "unknown" },
        completedAt: new Date(),
      },
    });
    console.error("CJ sync failed", e);
  } finally {
    running = false;
    // Anything else the sync repriced (approvals, Added Products) gets its sale price back too.
    await checkSales();
  }
}

/**
 * Store sale (Christmas 2026): ends a sale whose time is up (prices go back) and keeps the live
 * sale's prices on. Runs every hour, after each CJ sync and at start-up. Help: docs/CHRISTMAS-SALE.md
 */
async function checkSales() {
  try {
    const { applied, restored } = await runSales();
    if (applied || restored)
      console.log(`Sale: ${applied} prices put on sale, ${restored} put back to regular`);
    // US launch offer (5% share until Mar 8, 2027, then 30%): docs/US-LAUNCH-PRICES.md
    const us = await applyUsShare();
    if (us) console.log(`US share: ${us} prices set to the current share`);
  } catch (e) {
    console.error("Sale check failed", e);
  }
}

// CJ sync: once a day at 04:00 UTC (11 pm Boston), after the 03:15 token check.
cron.schedule("0 4 * * *", () => void sync());
// Country chapters: once a day at 02:00 UTC, before the main sync, so they get CJ API points first.
cron.schedule("0 2 * * *", () => void syncChapters());
// Zambeel (Saudi Arabia, UAE and Pakistan chapters): once a day at 05:15 UTC, and at start-up
// for any chapter that has not finished one in the last 20 hours,
// only for ZAMBEEL_SYNC_SA / ZAMBEEL_SYNC_AE / ZAMBEEL_SYNC_PK = true. Separate from CJ, so it
// runs even when CJ is down. Help: docs/SA-AE.md, docs/PK.md
// Then Arabic/Urdu names and descriptions for new or changed Saudi, UAE and Pakistan products
// (off until ANTHROPIC_API_KEY is set; capped per day). Help: docs/ARABIC-URDU.md
const translateAfter = () =>
  void translateProducts().catch((e) => console.error("Translations failed", e));
cron.schedule(
  "15 5 * * *",
  () =>
    void syncZambeel()
      .catch((e) => console.error("Zambeel sync failed", e))
      .finally(translateAfter),
);
// CJ access token: checked daily and renewed a day before it expires (needs CJ_API_KEY).
cron.schedule("15 3 * * *", () => void renewCjToken());
// Amazon US/CA/MX: re-check CJ stock and cost for live listings once a day, after the sync.
cron.schedule("30 4 * * *", () => void checkAmazonListings());
// SP-API (live keys only): new/cancelled Amazon orders every hour; price/qty push after the
// CJ check when SPAPI_PUSH_PRICES=true. Help: docs/SP-API.md
cron.schedule("20 * * * *", () => void syncAmazonOrders());
cron.schedule("15 5 * * *", () => void pushAmazonPrices());
// Customer order emails: CJ tracking -> "shipped" / "delivered" emails, every 12 hours
// (05:45 and 17:45 UTC, i.e. 12:45 am / 12:45 pm Boston). Help: docs/ORDER-EMAILS.md
cron.schedule("45 5,17 * * *", () => void runOrderEmails());
// Store sale: start/end on time and keep sale prices on (every hour at :05).
cron.schedule("5 * * * *", () => void checkSales());
void checkSales();
// Start-up: a job still marked RUNNING was cut off by the restart (only this worker runs jobs), so
// mark it failed; otherwise it looks like a run in progress for ever (Dec 9, 2026).
const startupCleanup = db.syncJob
  .updateMany({
    where: { status: "RUNNING" },
    data: {
      status: "FAILED",
      details: { message: "Stopped by a worker restart" },
      completedAt: new Date(),
    },
  })
  .then((r) => r.count && console.log(`Start-up: ${r.count} interrupted sync job(s) marked failed`))
  .catch((e) => console.error("Start-up job cleanup failed", e));
// Start-up: run the country chapters if none of them finished in the last 20 hours.
void (async () => {
  await startupCleanup;
  const done = await db.syncJob.findFirst({
    where: {
      type: { in: CHAPTER_JOB_TYPES },
      status: { in: ["COMPLETED", "COMPLETED_WITH_ERRORS"] },
      startedAt: { gte: new Date(Date.now() - 20 * 3600_000) },
    },
    select: { id: true },
  });
  if (done) console.log("Chapter sync at start-up skipped: one finished in the last 20 hours");
  else await syncChapters();
})().catch((e) => console.error("Start-up chapter sync check failed", e));
// Start-up: run the CJ sync only if none has started in the last 20 hours. Every deploy restarts
// the worker, and a full sync on each restart used up CJ's daily API points (Dec 8, 2026).
void (async () => {
  await startupCleanup;
  const recent = await db.syncJob.findFirst({
    where: { type: "CJ_PRODUCTS", startedAt: { gte: new Date(Date.now() - 20 * 3600_000) } },
    select: { id: true },
  });
  if (recent) console.log("CJ sync at start-up skipped: one ran in the last 20 hours");
  else await sync();
})().catch((e) => console.error("Start-up CJ sync check failed", e));
void startupCleanup
  .then(() => syncZambeel({ skipIfWithinHours: 20 }))
  .catch((e) => console.error("Zambeel sync failed", e))
  .finally(translateAfter);

const shutdown = () => void db.$disconnect().finally(() => process.exit(0));
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
