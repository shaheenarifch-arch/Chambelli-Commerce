import type { CJConnector, CJProductVariant } from "./index.js";

/**
 * US sizes and colours (Shaheen, Dec 2026): every CJ variant of a product (size, colour, ...)
 * becomes its own option on the product page, with its own price, photo and CJ US-warehouse
 * stock, and its CJ variant id (vid) so an order names the exact item to ship.
 *
 * A product with one CJ variant keeps the single "Ships from US" option (SKU `{product}-US`).
 * A product with several gets one option per variant (SKU `{CJ variant SKU}-US`, name such as
 * "Red / M") and its old "Ships from US" option is switched off.
 * Help: docs/CJ-SITE-MAP.md ("Sizes and colours").
 */

/**
 * True when CJ says it no longer sells the product ("Product has been removed from shelves").
 * Any other CJ error (rate limit, API points, outage) is false, so stock is kept as it was.
 * Help: docs/CJ-SITE-MAP.md ("Discontinued products")
 */
export function isDiscontinued(e: unknown): boolean {
  return e instanceof Error && /removed from shelves/i.test(e.message);
}

export const US_SINGLE_NAME = "Ships from US";

export interface UsVariantInput {
  productId: string;
  productSku: string;
  /** CJ product id. */
  pid: string;
  /** Product-level CJ cost, used when CJ returns no priced variant. */
  fallbackCost: number;
  /** US shipping built into the price. */
  shipping: number;
}

export interface UsVariantRow {
  sku: string;
  name: string;
  cost: number;
  price: number;
  quantity: number;
  supplierVariantId: string | null;
  imageUrl: string | null;
}

/** Shows option values as "Red / M". */
export const optionName = (options: string[]) => options.join(" / ");

/**
 * Works out the US option rows for a product from its CJ variants and stock (pure, for tests).
 * When CJ sends no per-variant US figures, each variant gets the product's US total, so sizes
 * aren't hidden by mistake; CJ's order check is the final word on stock.
 */
export function usVariantRows(
  input: Pick<UsVariantInput, "productSku" | "fallbackCost">,
  variants: CJProductVariant[],
  stock: { total: number; known: boolean; byVid: Record<string, number> },
  priceFor: (cost: number) => number,
): UsVariantRow[] {
  const usable = variants.filter((v) => v.cost > 0);
  if (usable.length <= 1) {
    const v = usable[0];
    const cost = v?.cost ?? input.fallbackCost;
    return [
      {
        sku: `${input.productSku}-US`,
        name: US_SINGLE_NAME,
        cost,
        price: priceFor(cost),
        quantity: stock.total,
        supplierVariantId: v?.vid ?? null,
        imageUrl: v?.image ?? null,
      },
    ];
  }
  const seen = new Set<string>();
  const rows: UsVariantRow[] = [];
  for (const v of usable) {
    const sku = `${v.sku || v.vid}-US`;
    if (seen.has(sku)) continue;
    seen.add(sku);
    const opts = v.options.length ? v.options : [v.sku || v.vid];
    rows.push({
      sku,
      name: optionName(opts).slice(0, 120),
      cost: v.cost,
      price: priceFor(v.cost),
      quantity: stock.known ? (stock.byVid[v.vid] ?? 0) : stock.total,
      supplierVariantId: v.vid,
      imageUrl: v.image,
    });
  }
  return rows;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Brings a product's US options in line with CJ (two CJ calls, one second apart) and returns
 * the US stock across them. Switches off US options CJ no longer has.
 */
export async function syncUsVariants(
  cj: CJConnector,
  input: UsVariantInput,
  priceFor: (cost: number) => number,
): Promise<number> {
  // Loaded here, not at the top, so importing @chambelli/cj never needs a database.
  const { db } = await import("@chambelli/database");
  const variants = await cj.productVariantsByPid(input.pid).catch((e) => {
    if (isDiscontinued(e)) throw e; // no longer sold: the caller takes it off sale
    return [] as CJProductVariant[];
  });
  await sleep(1100); // CJ allows one request per second
  const stock = await cj.stockByPid(input.pid, "US");
  const rows = usVariantRows(input, variants, stock, priceFor);
  for (const r of rows) {
    const values = {
      name: r.name,
      cost: r.cost,
      shippingCost: input.shipping,
      price: r.price,
      quantity: r.quantity,
      supplierVariantId: r.supplierVariantId,
      imageUrl: r.imageUrl,
      active: true,
    };
    await db.productVariant.upsert({
      where: { sku: r.sku },
      create: {
        productId: input.productId,
        sku: r.sku,
        currency: "USD",
        warehouse: "US",
        ...values,
      },
      update: values,
    });
  }
  // Switch off US options that are no longer offered (e.g. the old single option).
  await db.productVariant.updateMany({
    where: {
      productId: input.productId,
      currency: "USD",
      warehouse: "US",
      sku: { notIn: rows.map((r) => r.sku) },
      active: true,
    },
    data: { active: false },
  });
  return rows.reduce((n, r) => n + Math.max(0, r.quantity), 0);
}
