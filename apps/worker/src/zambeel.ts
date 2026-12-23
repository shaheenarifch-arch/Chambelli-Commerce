import { readFile } from "node:fs/promises";
import { db, SupplierType, ProductStatus, Prisma } from "@chambelli/database";
import { InventoryService } from "@chambelli/inventory";
import {
  GULF_LIST,
  gulfPrice,
  gulfSettings,
  holdPriceChange,
  type GulfChapter,
} from "@chambelli/pricing";
import {
  countryVariants,
  plainDescription,
  sellable,
  zambeelBlockReason,
  zambeelOptionNames,
  zambeelSiteFor,
  zambeelVariantOptions,
  type ZambeelMap,
  type ZambeelProduct,
} from "./zambeel-rules.js";

/**
 * Saudi Arabia, UAE and Pakistan chapters (Dec 2026), stocked from Zambeel instead of CJ. Once a
 * day it reads Zambeel's public catalog for each switched-on country (ZAMBEEL_SYNC_SA / _AE / _PK),
 * keeps products stocked for that country that pass the rules in config/zambeel-map.json (no
 * China shipping, Gold-only products, health claims or likely fakes), and saves up to 50 per
 * department as drafts, priced in SAR/AED/PKR with Zambeel's delivery built in. Approve them on the hub's Carousels page.
 * Prices of approved products wait for your OK there when Zambeel's price moves (price hold).
 * Products Zambeel stops stocking drop off chambelli.com by themselves. Help: docs/SA-AE.md, docs/PK.md
 */
const MAP_URL = new URL("../../../config/zambeel-map.json", import.meta.url);
/** Zambeel's catalog store (the shop behind products.myzambeel.com). */
const CATALOG_URL = (process.env.ZAMBEEL_CATALOG_URL || "https://9039b4.myshopify.com").replace(
  /\/$/,
  "",
);
const PAGE_SIZE = 250;
const SITE_PLACEMENT = "article-footer";
/** Zambeel's catalog says "available" but not how many: this many is shown as in stock. */
const ASSUMED_STOCK = Math.max(1, Number(process.env.ZAMBEEL_ASSUMED_STOCK ?? 10) || 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function loadZambeelMap(): Promise<ZambeelMap | null> {
  try {
    return JSON.parse(await readFile(MAP_URL, "utf8")) as ZambeelMap;
  } catch (e) {
    console.error("config/zambeel-map.json could not be read:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** One page of a Zambeel collection, retrying politely when Zambeel says "too many requests". */
async function fetchPage(collection: string, page: number): Promise<ZambeelProduct[]> {
  const url = `${CATALOG_URL}/collections/${encodeURIComponent(collection)}/products.json?limit=${PAGE_SIZE}&page=${page}`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      headers: {
        accept: "application/json",
        "user-agent": "Chambelli/1.0 (+https://chambelli.com)",
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (res.ok) {
      const body = (await res.json()) as { products?: ZambeelProduct[] };
      return body.products ?? [];
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await sleep(attempt * 10_000);
      continue;
    }
    throw new Error(`Zambeel catalog ${collection} page ${page}: HTTP ${res.status}`);
  }
}

/** Switched-on Gulf chapters, in table order. */
export function zambeelChaptersOn(env: Record<string, string | undefined> = process.env) {
  return GULF_LIST.filter((c) => env[`ZAMBEEL_SYNC_${c.market}`] === "true");
}

let running = false;

/**
 * Runs every switched-on Gulf chapter, one after the other. With `skipIfWithinHours` (used at
 * start-up), a chapter whose sync finished that recently is left for the next daily run, so a
 * restart doesn't load the small server with a full catalog sync. Help: docs/SA-AE.md
 */
export async function syncZambeel({ skipIfWithinHours = 0 }: { skipIfWithinHours?: number } = {}) {
  let chapters = zambeelChaptersOn();
  if (chapters.length && skipIfWithinHours > 0) {
    const done = await db.syncJob.findMany({
      where: {
        type: { in: chapters.map((c) => `ZAMBEEL_PRODUCTS_${c.market}`) },
        status: { in: ["COMPLETED", "COMPLETED_WITH_ERRORS"] },
        startedAt: { gte: new Date(Date.now() - skipIfWithinHours * 3600_000) },
      },
      select: { type: true },
    });
    const recent = new Set(done.map((j) => j.type));
    const skipped = chapters.filter((c) => recent.has(`ZAMBEEL_PRODUCTS_${c.market}`));
    if (skipped.length)
      console.log(
        `Zambeel sync at start-up skipped for ${skipped.map((c) => c.market).join(", ")}: finished in the last ${skipIfWithinHours} hours`,
      );
    chapters = chapters.filter((c) => !skipped.includes(c));
  }
  if (!chapters.length) return;
  if (running) {
    console.log("Zambeel sync skipped: previous run still in progress");
    return;
  }
  running = true;
  try {
    const map = await loadZambeelMap();
    if (!map) return;
    for (const ch of chapters) await syncZambeelChapter(ch, map);
  } finally {
    running = false;
  }
}

export async function syncZambeelChapter(chapter: GulfChapter, map: ZambeelMap) {
  const settings = gulfSettings(chapter, process.env);
  const allowChina = process.env.ZAMBEEL_ALLOW_CHINA === "true";
  // Products only Zambeel Gold members may sell (tagged "gold"/"private"): skipped on the free plan.
  const allowGold = process.env.ZAMBEEL_GOLD === "true";
  const maxPages = Math.max(1, Number(process.env.ZAMBEEL_MAX_PAGES ?? 100) || 100);
  const delayMs = Math.max(0, Number(process.env.ZAMBEEL_DELAY_MS ?? 1500) || 0);
  const perSite = map.productsPerSite > 0 ? map.productsPerSite : 50;
  const suffix = `-${chapter.market}`;
  const warehouse = `ZAMBEEL-${chapter.market}`;

  const supplierSlug = `zambeel-${chapter.tag}`;
  const supplier = await db.supplier.upsert({
    where: { slug: supplierSlug },
    update: { active: true },
    create: {
      name: `Zambeel (${chapter.name})`,
      slug: supplierSlug,
      type: SupplierType.ZAMBEEL,
    },
  });
  const job = await db.syncJob.create({
    data: {
      supplierId: supplier.id,
      type: `ZAMBEEL_PRODUCTS_${chapter.market}`,
      status: "RUNNING",
    },
  });

  // This market's department sources: a Website row each (like the CJ site map), and how many
  // products each already carries, so a source never passes productsPerSite.
  const sites = new Map<string, { id: string; room: number }>();
  for (const s of map.sites.filter((x) => x.market === chapter.market)) {
    const site = await db.website
      .upsert({
        where: { slug: s.slug },
        update: { market: chapter.market, currency: chapter.currency },
        create: {
          name: s.name,
          slug: s.slug,
          domain: s.domain,
          category: s.productTypes[0] ?? "general",
          market: chapter.market,
          currency: chapter.currency,
        },
      })
      .catch((e: unknown) => {
        console.error(
          `${s.slug}: could not create its website record (domain "${s.domain}" must be unique):`,
          e instanceof Error ? e.message : e,
        );
        return null;
      });
    if (!site) continue;
    const have = await db.productAssignment.count({
      where: { websiteId: site.id, placement: SITE_PLACEMENT, active: true },
    });
    sites.set(s.slug, { id: site.id, room: perSite - have });
  }

  const inventory = new InventoryService();
  const seen = new Set<string>(); // supplierProductId of products still sellable this run
  let processed = 0;
  let blocked = 0;
  let noRoom = 0;
  let finishedAllPages = false;
  const errors: Array<{ id: string; message: string }> = [];

  const save = async (p: ZambeelProduct) => {
    const reason = zambeelBlockReason(p, map, allowChina, allowGold);
    if (reason) {
      blocked++;
      return;
    }
    const site = zambeelSiteFor(p.product_type, chapter.market, map.sites);
    const slot = site ? sites.get(site.slug) : undefined;
    if (!site || !slot) return;
    const variants = countryVariants(p, chapter).filter(sellable);
    if (!variants.length) return;
    const priced = variants
      .map((v) => ({ v, priced: gulfPrice(Number(v.price), settings) }))
      .filter(
        (
          x,
        ): x is {
          v: (typeof variants)[number];
          priced: NonNullable<ReturnType<typeof gulfPrice>>;
        } => !!x.priced && x.priced.price >= settings.minPrice,
      );
    if (!priced.length) return;

    const supplierProductId = String(p.id);
    const known = await db.supplierProduct.findUnique({
      where: { supplierId_supplierProductId: { supplierId: supplier.id, supplierProductId } },
      select: { productId: true },
    });
    // A product new to this market only comes in while its department has room.
    if (!known && slot.room <= 0) {
      noRoom++;
      return;
    }
    seen.add(supplierProductId);

    const sku = `ZB-${p.id}`;
    const optionNames = zambeelOptionNames(p);
    const hasOptions = priced.length > 1 || priced.some((x) => zambeelVariantOptions(x.v).length);
    const product = await db.product.upsert({
      where: { sku },
      create: {
        sku,
        slug: `zb-${p.handle}`.slice(0, 180),
        title: p.title,
        description: plainDescription(p.body_html),
        imageUrl: p.images?.[0]?.src ?? null,
        category: p.product_type || "general",
        tags: [chapter.tag],
        supplierType: SupplierType.ZAMBEEL,
        status: ProductStatus.DRAFT,
        hasOptions,
        optionNames: hasOptions ? optionNames : [],
      },
      update: {
        title: p.title,
        description: plainDescription(p.body_html),
        imageUrl: p.images?.[0]?.src ?? null,
        hasOptions,
        optionNames: hasOptions ? optionNames : [],
      },
    });
    if (!product.tags.includes(chapter.tag)) {
      await db.product.update({ where: { id: product.id }, data: { tags: { push: chapter.tag } } });
    }
    const first = priced[0]!;
    await db.supplierProduct.upsert({
      where: { supplierId_supplierProductId: { supplierId: supplier.id, supplierProductId } },
      create: {
        supplierId: supplier.id,
        productId: product.id,
        supplierProductId,
        supplierSku: first.v.sku!.trim(),
        supplierPrice: Number(first.v.price),
        supplierStock: ASSUMED_STOCK,
        warehouse,
        country: chapter.shipTo,
        raw: { handle: p.handle, productType: p.product_type ?? null } as Prisma.InputJsonValue,
        lastSyncAt: new Date(),
      },
      update: {
        supplierSku: first.v.sku!.trim(),
        supplierPrice: Number(first.v.price),
        supplierStock: ASSUMED_STOCK,
        lastSyncAt: new Date(),
      },
    });

    const keep = new Set<string>();
    for (const [position, { v, priced: pr }] of priced.entries()) {
      const vsku = `ZB-${v.id}${suffix}`;
      keep.add(vsku);
      const opts = zambeelVariantOptions(v);
      const values = {
        cost: pr.cost,
        shippingCost: pr.shipping,
        currency: chapter.currency,
        warehouse,
        // "Ships from …" marks a product without colours/sizes (orders then name just the product).
        name: opts.length ? opts.join(" / ") : chapter.shipsFrom,
        options: opts,
        position,
        // Zambeel's SKU for this country and colour/size: the Zambeel order file names it.
        supplierVariantId: v.sku!.trim(),
        imageUrl: v.featured_image?.src ?? null,
        active: true,
      };
      // Price hold (approved products): a sync never changes a price shoppers already see; the
      // new price waits on the hub's Carousels page. Drafts simply take the new price.
      const existing = await db.productVariant.findUnique({ where: { sku: vsku } });
      const live = product.status !== ProductStatus.DRAFT;
      const hold =
        existing && live
          ? holdPriceChange(
              Number(existing.price),
              pr.price,
              existing.declinedPrice === null ? null : Number(existing.declinedPrice),
            )
          : null;
      const variant = await db.productVariant.upsert({
        where: { sku: vsku },
        create: { ...values, price: pr.price, productId: product.id, sku: vsku },
        update: {
          ...values,
          ...(live
            ? {
                pendingPrice: hold?.pendingPrice ?? null,
                pendingPriceAt:
                  hold?.pendingPrice == null
                    ? null
                    : existing?.pendingPrice != null &&
                        Math.abs(Number(existing.pendingPrice) - hold.pendingPrice) < 0.005
                      ? existing.pendingPriceAt
                      : new Date(),
              }
            : { price: pr.price, pendingPrice: null, pendingPriceAt: null }),
        },
      });
      await inventory.update(variant.id, ASSUMED_STOCK, supplierSlug);
    }
    // Colours/sizes Zambeel no longer sells in this country drop off.
    await db.productVariant.updateMany({
      where: {
        productId: product.id,
        currency: chapter.currency,
        warehouse,
        sku: { notIn: [...keep] },
      },
      data: { quantity: 0 },
    });

    const linked = await db.productAssignment.createMany({
      data: [{ productId: product.id, websiteId: slot.id, placement: SITE_PLACEMENT }],
      skipDuplicates: true,
    });
    slot.room -= linked.count;
    processed++;
  };

  try {
    for (let page = 1; page <= maxPages; page++) {
      if (page > 1 && delayMs) await sleep(delayMs);
      const products = await fetchPage(chapter.collection, page);
      if (!products.length) {
        finishedAllPages = true;
        break;
      }
      for (const p of products) {
        try {
          await save(p);
        } catch (e) {
          errors.push({ id: String(p.id), message: e instanceof Error ? e.message : "unknown" });
        }
      }
    }
    // Products Zambeel no longer stocks for this country (or now blocked) go out of stock here.
    // Only after a full read: a run cut short must not empty the shop.
    let dropped = 0;
    if (finishedAllPages) {
      const gone = await db.supplierProduct.findMany({
        where: { supplierId: supplier.id, supplierProductId: { notIn: [...seen] } },
        select: { productId: true },
      });
      if (gone.length) {
        const r = await db.productVariant.updateMany({
          where: {
            productId: { in: gone.map((g) => g.productId) },
            currency: chapter.currency,
            warehouse,
            quantity: { gt: 0 },
          },
          data: { quantity: 0 },
        });
        dropped = r.count;
      }
    } else {
      console.warn(
        `${chapter.name} (Zambeel): stopped at ZAMBEEL_MAX_PAGES=${maxPages} before the end of the catalog; nothing was taken out of stock`,
      );
    }
    await db.syncJob.update({
      where: { id: job.id },
      data: {
        status: errors.length ? "COMPLETED_WITH_ERRORS" : "COMPLETED",
        processed,
        failures: errors.length,
        details: { blocked, noRoom, dropped, errors: errors.slice(0, 100) },
        completedAt: new Date(),
      },
    });
    console.log(
      `${chapter.name} (Zambeel) sync finished: ${processed} products, ${blocked} blocked, ${noRoom} over the department limit, ${dropped} variants out of stock, ${errors.length} failures`,
    );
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
    console.error(`${chapter.name} (Zambeel) sync failed`, e);
  }
}
