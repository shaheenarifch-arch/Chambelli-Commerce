import { db, ProductStatus, SupplierType, AmazonListingState } from "@chambelli/database";
import {
  addedProductStore,
  syncUsVariants,
  type CJConnector,
  type SiteMap,
  type SizeChart,
} from "@chambelli/cj";
import { usPrice } from "@chambelli/pricing";
import { AmazonService, settingsFromEnv } from "@chambelli/amazon";

/**
 * Your CJ "Added Products" go live straight away, no approval step (Shaheen, Dec 2026):
 *  1. clothing goes on shopdress.us (and so on chambelli.com/us); everything else on
 *     chambelli.com/us only, in the department of its CJ category. No other site gets them;
 *  2. it is priced at the US share (5% until Mar 8, 2027, then 30%) with US shipping included, and its stock is set from CJ's
 *     US warehouse (no US stock = shown as sold out until CJ restocks). Each CJ size/colour
 *     becomes its own option with its own price, photo and stock (syncUsVariants);
 *  3. when CJ's cost changes, the price is redone the same way so the margin holds;
 *  4. ones not yet on Love and Care (Amazon US) are drafted there, and approved when the price
 *     lands in $20-99, ready in the dashboard's new-listings upload file. Every product live on
 *     shopdress.us and chambelli.com is drafted the same way (Shaheen, Dec 2026: "products from
 *     both sites ... also be sold on Amazon"), leaving out low-stock and China-shipped items.
 * Help: docs/CJ-SITE-MAP.md ("Added Products go live by themselves").
 */

const PLACEMENT = "article-footer";
export const ADDED_TAG = "cj-added";
/** Love and Care price range for automatic approval (USD). Outside it, drafts wait for you. */
export const AMAZON_MIN_PRICE = 20;
export const AMAZON_MAX_PRICE = 99;
/** Sites whose live products are also sold on Love and Care (Amazon US). */
export const AMAZON_SITES = ["shopdress", "chambelli"];
/** Most new Amazon drafts per day (each takes about 4 seconds of CJ lookups). */
const AMAZON_DRAFTS_PER_RUN = Number(process.env.CJ_ADDED_AMAZON_PER_RUN ?? 100);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** US site price: the US share (5% until Mar 8, 2027, then 30%; pricing/us.ts) on CJ cost + US
 * shipping, ending in .99 (same as Approve). */
export const usSitePrice = (cost: number, shipping: number) => usPrice(cost, shipping);

/** True when the Amazon price fits the automatic-approval range. */
export const amazonPriceFits = (price: number | null) =>
  price !== null && price >= AMAZON_MIN_PRICE && price <= AMAZON_MAX_PRICE;

/** Steps 1-3: puts every Added Product live on its site, priced, with CJ US stock. */
export async function publishAddedProducts(cj: CJConnector, map: SiteMap) {
  const raw = process.env.SITE_US_SHIPPING_COST;
  const shipping = raw !== undefined && raw !== "" && Number(raw) >= 0 ? Number(raw) : null;
  if (shipping === null) {
    console.warn("Added Products not published: set SITE_US_SHIPPING_COST on the server first");
    return;
  }
  const products = await db.product.findMany({
    where: { supplierType: SupplierType.CJ, tags: { has: ADDED_TAG } },
    include: {
      supplierProducts: { where: { country: null }, take: 1 },
      variants: { where: { currency: "USD", warehouse: "US", active: true } },
      assignments: { where: { placement: PLACEMENT } },
    },
  });
  // chambelli.com sells non-clothing Added Products under its own name (not a carousel site).
  const chambelli = await db.website.upsert({
    where: { slug: "chambelli" },
    update: {},
    create: {
      name: "Chambelli",
      slug: "chambelli",
      domain: "chambelli.com",
      category: "general",
      market: "US",
      currency: "USD",
    },
  });
  const shopdress = await db.website.findUnique({ where: { slug: "shopdress" } });
  let linked = 0;
  let priced = 0;
  let noSite = 0;
  let calls = 0;
  for (const p of products) {
    try {
      // 1. shopdress.us or chambelli.com. A product you took off yourself (inactive link) stays off.
      const slug = addedProductStore(map, p);
      const site = slug === "shopdress" ? shopdress : chambelli;
      if (!site) {
        noSite++;
        continue;
      }
      if (!p.assignments.some((a) => a.websiteId === site.id)) {
        await db.productAssignment.createMany({
          data: [{ productId: p.id, websiteId: site.id, placement: PLACEMENT }],
          skipDuplicates: true,
        });
        linked++;
      }
      // 2-3. Price, sizes/colours and stock, when new (CJ cost changes: refreshSiteStock).
      const sp = p.supplierProducts[0];
      const cost = sp ? Number(sp.supplierPrice) : 0;
      if (!sp || !(cost > 0)) continue;
      // Products with sizes/colours imported from CJ are kept current by the daily refresh
      // (refreshSiteStock); here only new products, a shipping change or a CJ cost change.
      const v = p.variants[0];
      const fresh =
        !!v &&
        Number(v.shippingCost) === shipping &&
        (v.supplierVariantId ? true : Number(v.cost) === cost);
      if (fresh && p.status !== ProductStatus.DRAFT) continue;
      if (calls++ > 0) await sleep(1100); // CJ allows one request per second
      const stock = await syncUsVariants(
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
      await db.product.update({
        where: { id: p.id },
        data: { status: stock > 0 ? ProductStatus.ACTIVE : ProductStatus.OUT_OF_STOCK },
      });
      priced++;
    } catch (e) {
      console.warn(`Added Product ${p.sku} not published:`, e instanceof Error ? e.message : e);
    }
  }
  console.log(
    `Added Products: ${products.length} checked, ${linked} put on a site, ${priced} priced/live` +
      (noSite ? `, ${noSite} clothing items waiting for the shopdress site to exist` : ""),
  );
}

/**
 * Step 4: drafts Love and Care (Amazon US) listings for Added Products and for everything live on
 * shopdress.us and chambelli.com that is not on Amazon yet. Only CJ US-warehouse stock counts, so
 * items that would ship from China or are low on stock are skipped (and tried again next run).
 */
export async function draftAddedForAmazon(cj: CJConnector) {
  const products = await db.product.findMany({
    where: {
      supplierType: SupplierType.CJ,
      OR: [
        { tags: { has: ADDED_TAG } },
        {
          status: ProductStatus.ACTIVE,
          assignments: {
            some: { active: true, website: { slug: { in: AMAZON_SITES } } },
          },
        },
      ],
    },
    include: {
      supplierProducts: { where: { country: null }, take: 1 },
    },
    orderBy: { createdAt: "asc" },
  });
  // Anything already on Amazon US in any state (live, waiting, turned down) is left alone.
  const known = await db.amazonListing.findMany({
    where: { marketplace: "US" },
    select: { cjSku: true, productId: true },
  });
  // CJ variant SKUs start with the product SKU (e.g. CJAB1234567 -> CJAB1234567-Red).
  const onAmazon = (p: { id: string; sku: string }) =>
    known.some((k) => k.productId === p.id || (k.cjSku ?? "").startsWith(p.sku));
  const todo = products.filter((p) => p.supplierProducts[0] && !onAmazon(p));
  const amazon = new AmazonService();
  const settings = settingsFromEnv(process.env, "US");
  let drafted = 0;
  let approved = 0;
  for (const p of todo.slice(0, AMAZON_DRAFTS_PER_RUN)) {
    try {
      await sleep(1100);
      // One listing per product: every size/colour CJ stocks in its US warehouse (5+ units) is
      // a child under one parent, with the size chart. Nothing that ships from China.
      const r = await amazon.proposeProduct(cj, settings, {
        pid: p.supplierProducts[0].supplierProductId,
        productSku: p.sku,
        productId: p.id,
        // The chart the size-chart step saved (null = CJ has none); asked from CJ if never checked.
        sizeChart: p.sizeChartCheckedAt ? ((p.sizeChart as SizeChart | null) ?? null) : undefined,
      });
      if (!r.ok || !r.ids.length) continue;
      drafted++;
      // Approve straight away only when every size is priced within $20-99 and nothing needs a
      // look (no missing size chart, no unclear sizes). The rest wait on the hub.
      const rows = await db.amazonListing.findMany({ where: { id: { in: r.ids } } });
      const ready =
        !r.alerts.length &&
        rows.every(
          (l) =>
            l.state === AmazonListingState.PROPOSED &&
            amazonPriceFits(l.price ? Number(l.price) : null),
        );
      if (ready) {
        await amazon.setProposalState(r.ids[0], "APPROVED");
        if (!rows[0]?.parentSku)
          for (const id of r.ids.slice(1)) await amazon.setProposalState(id, "APPROVED");
        approved++;
      }
    } catch (e) {
      console.warn(`Amazon draft for ${p.sku} failed:`, e instanceof Error ? e.message : e);
    }
  }
  console.log(
    `Love and Care: ${todo.length} Added/shopdress/chambelli products not on Amazon US, ` +
      `${drafted} drafted, ` +
      `${approved} approved for the new-listings file ($${AMAZON_MIN_PRICE}-${AMAZON_MAX_PRICE})`,
  );
}
