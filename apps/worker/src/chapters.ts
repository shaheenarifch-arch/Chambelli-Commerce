import { db, SupplierType, ProductStatus, Prisma } from "@chambelli/database";
import { CJConnector, parseCJPrice, titleFitsSite, type CJItem, type SiteMap } from "@chambelli/cj";
import {
  chapterPrice,
  chapterSettings,
  holdPriceChange,
  type WarehouseChapter,
} from "@chambelli/pricing";
import { InventoryService } from "@chambelli/inventory";

/**
 * Mexico, Australia, Malaysia and Indonesia chapter sync (Dec 2026), one country at a time: only
 * CJ products with stock in the chapter's warehouse (its own country; China for Malaysia and
 * Indonesia, docs/MY-ID.md; Brazil, docs/BR.md). Each one gets a variant in the chapter currency
 * ("<sku>-MX" in MXN, "<sku>-AU" in AUD) priced for a 30% margin with local delivery built in,
 * plus GST/IVA when *_TAX_PERCENT is set. New products stay DRAFT until you approve them.
 * Built the same way as the Germany sync (de.ts). Help: docs/MX-AU.md
 */
const DELAY_MS = 1100; // CJ allows one request per second
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * CJ's daily API points ran out every night (Dec 2026): each chapter re-checked warehouse stock one
 * product at a time, drafts included, so Indonesia (last) got 3 products and the main US/UK/Germany
 * sync then failed with "Insufficient API points". Now a product that is not live (still a draft
 * waiting for approval) keeps the stock from its last check for CJ_CHAPTER_RECHECK_DAYS days (7).
 * The list it comes from already only holds items with stock in that country (minInventory 1).
 * Live products and new products are still checked every night. Help: docs/MX-AU.md
 */
export async function stockFromRecentCheck(
  supplierId: string,
  pid: string,
): Promise<number | null> {
  const days = Number(process.env.CJ_CHAPTER_RECHECK_DAYS ?? 7);
  if (!(days > 0)) return null;
  const prev = await db.supplierProduct.findUnique({
    where: { supplierId_supplierProductId: { supplierId, supplierProductId: pid } },
    select: { supplierStock: true, lastSyncAt: true, product: { select: { status: true } } },
  });
  if (!prev?.lastSyncAt || prev.product.status === ProductStatus.ACTIVE) return null;
  if (Date.now() - prev.lastSyncAt.getTime() > days * 86400_000) return null;
  return prev.supplierStock;
}

/** Placement of the website carousels (same as the main sync). */
const SITE_PLACEMENT = "article-footer";
const TERM_PAGE_SIZE = 50;
export async function syncChapter(
  cj: CJConnector,
  chapter: WarehouseChapter,
  map: SiteMap | null = null,
) {
  const COUNTRY = chapter.country;
  const TAG = chapter.tag;
  const SUFFIX = `-${chapter.market}`;
  // The general list pass suits a country's own warehouse. CJ's China warehouse (Malaysia,
  // Indonesia) holds over a million products, so there only the department searches run, unless
  // CJ_SYNC_MY_MAX_PAGES / CJ_SYNC_ID_MAX_PAGES is set. Help: docs/MY-ID.md
  const MAX_PAGES = Number(
    process.env[`CJ_SYNC_${chapter.market}_MAX_PAGES`] ?? (chapter.country === "CN" ? 0 : 20),
  );
  const settings = chapterSettings(chapter, process.env);
  if (!settings) {
    console.log(
      `${chapter.name} sync skipped: set USD_TO_${chapter.currency}_RATE and ${chapter.env}_SHIPPING_ESTIMATE_${chapter.currency} (docs/MX-AU.md)`,
    );
    return;
  }

  // A separate supplier record keeps this country's stock apart from the US/China sync of the same item.
  const supplierSlug = `cj-${TAG}`;
  const supplier = await db.supplier.upsert({
    where: { slug: supplierSlug },
    update: { active: true },
    create: {
      name: `CJ Dropshipping (${chapter.name} warehouses)`,
      slug: supplierSlug,
      type: SupplierType.CJ,
    },
  });
  const job = await db.syncJob.create({
    data: { supplierId: supplier.id, type: `CJ_PRODUCTS_${chapter.market}`, status: "RUNNING" },
  });
  const inventory = new InventoryService();
  let processed = 0;
  let skipped = 0;
  let reused = 0;
  const errors: Array<{ pid: string; message: string }> = [];

  const upsert = async (item: CJItem) => {
    const priceUsd = parseCJPrice(item.sellPrice ?? undefined);
    const priced = chapterPrice(priceUsd, settings);
    if (!priced || priced.price < settings.minPrice) return false;
    const kept = await stockFromRecentCheck(supplier.id, item.pid);
    if (kept === null) await sleep(DELAY_MS);
    const stock = kept ?? (await cj.warehouseStock(item.pid, COUNTRY));
    if (kept !== null) reused++;

    const sku = item.productSku ?? item.pid;
    const product = await db.product.upsert({
      where: { sku },
      create: {
        sku,
        slug: `cj-${item.pid}`,
        title: item.productNameEn ?? sku,
        imageUrl: item.productImage,
        category: "uncategorized",
        tags: [TAG],
        supplierType: SupplierType.CJ,
        status: ProductStatus.DRAFT,
      },
      update: { title: item.productNameEn ?? sku, imageUrl: item.productImage },
    });
    if (!product.tags.includes(TAG)) {
      await db.product.update({ where: { id: product.id }, data: { tags: { push: TAG } } });
    }
    await db.supplierProduct.upsert({
      where: {
        supplierId_supplierProductId: { supplierId: supplier.id, supplierProductId: item.pid },
      },
      create: {
        supplierId: supplier.id,
        productId: product.id,
        supplierProductId: item.pid,
        supplierSku: `${sku}${SUFFIX}`,
        supplierPrice: priceUsd,
        supplierStock: stock,
        warehouse: COUNTRY,
        country: COUNTRY,
        raw: item as unknown as Prisma.InputJsonValue,
        lastSyncAt: new Date(),
      },
      // A reused stock figure keeps its old check date, so it is checked again when it runs out.
      update:
        kept === null
          ? { supplierPrice: priceUsd, supplierStock: stock, lastSyncAt: new Date() }
          : { supplierPrice: priceUsd },
    });
    const price = chapter.shelfPrice(priced.price);
    const values = {
      cost: priced.cost,
      shippingCost: priced.shipping,
      currency: chapter.currency,
      warehouse: COUNTRY,
    };
    // Price hold: a sync never changes a price shoppers already see. A new price waits on the
    // hub's Carousels page until you accept it.
    const existing = await db.productVariant.findUnique({ where: { sku: `${sku}${SUFFIX}` } });
    const hold = existing
      ? holdPriceChange(
          Number(existing.price),
          price,
          existing.declinedPrice === null ? null : Number(existing.declinedPrice),
        )
      : null;
    const variant = await db.productVariant.upsert({
      where: { sku: `${sku}${SUFFIX}` },
      create: {
        ...values,
        price,
        productId: product.id,
        sku: `${sku}${SUFFIX}`,
        name: `Ships from ${chapter.shipsFrom}`,
      },
      update: {
        ...values,
        pendingPrice: hold?.pendingPrice ?? null,
        pendingPriceAt:
          hold?.pendingPrice == null
            ? null
            : existing?.pendingPrice != null &&
                Math.abs(Number(existing.pendingPrice) - hold.pendingPrice) < 0.005
              ? existing.pendingPriceAt
              : new Date(),
      },
    });
    // Applies the safety buffer and records a snapshot; zero stock hides it from the storefront.
    await inventory.update(variant.id, stock, supplierSlug);
    return true;
  };

  try {
    for await (const page of cj.allProducts(100, MAX_PAGES, DELAY_MS, {
      countryCode: COUNTRY,
      minInventory: 1,
    })) {
      for (const item of page) {
        try {
          if (await upsert(item)) processed++;
          else skipped++;
        } catch (e) {
          errors.push({ pid: item.pid, message: e instanceof Error ? e.message : "unknown" });
        }
      }
    }
    // Site-term pass: the general list above may hold little of a department, so each
    // chambelli.com department source of this chapter (mx-fashion, au-pets, ...) searches the
    // country's warehouse for its own terms and keeps titles that fit it. Help: docs/MX-AU.md
    for (const s of map?.sites ?? []) {
      if (s.market !== chapter.market || !s.terms?.length) continue;
      const site = await db.website.findUnique({ where: { slug: s.slug } });
      const have = site
        ? await db.productAssignment.count({
            where: { websiteId: site.id, placement: SITE_PLACEMENT, active: true },
          })
        : 0;
      const room = (map?.productsPerSite ?? 50) - have;
      if (room <= 0) continue;
      let found = 0;
      for (const term of s.terms) {
        if (found >= room * 2) break;
        await sleep(DELAY_MS);
        let items: CJItem[] = [];
        try {
          items = await cj.listProducts(1, TERM_PAGE_SIZE, {
            productNameEn: term,
            countryCode: COUNTRY,
            minInventory: 1,
          });
        } catch (e) {
          console.warn(
            `${s.domain}: CJ ${chapter.name} search "${term}" failed:`,
            e instanceof Error ? e.message : e,
          );
          continue;
        }
        for (const item of items) {
          if (!titleFitsSite(item.productNameEn ?? "", s)) continue;
          try {
            if (await upsert(item)) {
              processed++;
              found++;
            } else skipped++;
          } catch (e) {
            errors.push({ pid: item.pid, message: e instanceof Error ? e.message : "unknown" });
          }
        }
      }
      console.log(
        `${s.domain}: ${found} ${chapter.name}-stock products found from its search terms`,
      );
    }
    await db.syncJob.update({
      where: { id: job.id },
      data: {
        status: errors.length ? "COMPLETED_WITH_ERRORS" : "COMPLETED",
        processed,
        failures: errors.length,
        details: { skippedNoPrice: skipped, stockReused: reused, errors: errors.slice(0, 100) },
        completedAt: new Date(),
      },
    });
    console.log(
      `${chapter.name} sync finished: ${processed} products, ${skipped} skipped, ${errors.length} failures`,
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
    console.error(`${chapter.name} sync failed`, e);
  }
}
