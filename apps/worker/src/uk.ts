import { db, SupplierType, ProductStatus, Prisma } from "@chambelli/database";
import { stockFromRecentCheck } from "./chapters.js";
import { CJConnector, parseCJPrice, titleFitsSite, type CJItem, type SiteMap } from "@chambelli/cj";
import { ukPrice, UK_MIN_MARGIN_PERCENT, ending99, holdPriceChange } from "@chambelli/pricing";
import { InventoryService } from "@chambelli/inventory";

/**
 * UK chapter sync: only CJ products with stock in UK (GB) warehouses.
 * Each one gets a GBP variant ("<sku>-UK") priced for a 30% margin with UK shipping built in,
 * plus VAT when UK_VAT_PERCENT is set (leave 0 until you are VAT-registered).
 * New products stay DRAFT until you approve them, exactly like the US and Canada catalogs.
 * Help: docs/UK.md
 */
const COUNTRY = "GB";
const MAX_PAGES = Number(process.env.CJ_SYNC_UK_MAX_PAGES ?? 20);
const DELAY_MS = 1100; // CJ allows one request per second
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Placement of the website carousels (same as the main sync). */
const SITE_PLACEMENT = "article-footer";
const TERM_PAGE_SIZE = 50;

export async function syncUk(cj: CJConnector, map: SiteMap | null = null) {
  const rate = Number(process.env.USD_TO_GBP_RATE);
  const shipping = Number(process.env.UK_SHIPPING_ESTIMATE_GBP);
  if (!(rate > 0) || !(shipping >= 0) || !process.env.UK_SHIPPING_ESTIMATE_GBP) {
    console.log(
      "UK sync skipped: set USD_TO_GBP_RATE and UK_SHIPPING_ESTIMATE_GBP (see .env.example)",
    );
    return;
  }
  const margin = Number(process.env.UK_MIN_MARGIN_PERCENT ?? UK_MIN_MARGIN_PERCENT);
  const vat = Number(process.env.UK_VAT_PERCENT ?? 0);

  // A separate supplier record keeps UK stock apart from the US/China sync of the same item.
  const supplier = await db.supplier.upsert({
    where: { slug: "cj-gb" },
    update: { active: true },
    create: { name: "CJ Dropshipping (UK warehouses)", slug: "cj-gb", type: SupplierType.CJ },
  });
  const job = await db.syncJob.create({
    data: { supplierId: supplier.id, type: "CJ_PRODUCTS_UK", status: "RUNNING" },
  });
  const inventory = new InventoryService();
  let processed = 0;
  let skipped = 0;
  let reused = 0;
  const errors: Array<{ pid: string; message: string }> = [];

  const upsert = async (item: CJItem) => {
    const priceUsd = parseCJPrice(item.sellPrice ?? undefined);
    const priced = ukPrice(priceUsd, shipping, rate, margin, vat);
    if (!priced) return false;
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
        tags: ["uk"],
        supplierType: SupplierType.CJ,
        status: ProductStatus.DRAFT,
      },
      update: { title: item.productNameEn ?? sku, imageUrl: item.productImage },
    });
    if (!product.tags.includes("uk")) {
      await db.product.update({ where: { id: product.id }, data: { tags: { push: "uk" } } });
    }
    await db.supplierProduct.upsert({
      where: {
        supplierId_supplierProductId: { supplierId: supplier.id, supplierProductId: item.pid },
      },
      create: {
        supplierId: supplier.id,
        productId: product.id,
        supplierProductId: item.pid,
        supplierSku: `${sku}-UK`,
        supplierPrice: priceUsd,
        supplierStock: stock,
        warehouse: COUNTRY,
        country: COUNTRY,
        raw: item as unknown as Prisma.InputJsonValue,
        lastSyncAt: new Date(),
      },
      update:
        kept === null
          ? { supplierPrice: priceUsd, supplierStock: stock, lastSyncAt: new Date() }
          : { supplierPrice: priceUsd },
    });
    const price = ending99(priced.price);
    const values = {
      cost: priced.cost,
      shippingCost: priced.shipping,
      currency: "GBP",
      warehouse: COUNTRY,
    };
    // Price hold: a sync never changes a price shoppers already see. A new price waits on the
    // hub's Carousels page until you accept it.
    const existing = await db.productVariant.findUnique({ where: { sku: `${sku}-UK` } });
    const hold = existing
      ? holdPriceChange(
          Number(existing.price),
          price,
          existing.declinedPrice === null ? null : Number(existing.declinedPrice),
        )
      : null;
    const variant = await db.productVariant.upsert({
      where: { sku: `${sku}-UK` },
      create: {
        ...values,
        price,
        productId: product.id,
        sku: `${sku}-UK`,
        name: "Ships from the UK",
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
    await inventory.update(variant.id, stock, "cj-gb");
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
    // Site-term pass (Dec 2026): the general UK list holds only what CJ lists first, so the
    // chambelli.com/uk department sources (uk-fashion, uk-pets...) and the two UK websites search
    // CJ's UK warehouse for their own terms and keep titles that fit. Same as the Germany pass.
    // Help: docs/UK.md ("chambelli.com/uk departments")
    for (const s of map?.sites ?? []) {
      if (s.market !== "UK" || !s.terms?.length) continue;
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
            `${s.slug}: CJ UK search "${term}" failed:`,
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
      console.log(`${s.slug}: ${found} UK-stock products found from its search terms`);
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
      `UK sync finished: ${processed} products, ${skipped} skipped, ${errors.length} failures`,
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
    console.error("UK sync failed", e);
  }
}
