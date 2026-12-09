import type { GulfChapter } from "@chambelli/pricing";

/**
 * Zambeel order file (Saudi Arabia and UAE, docs/SA-AE.md): the CSV Zambeel's portal takes under
 * Orders → Bulk upload orders, in the column order of Zambeel's own sample file (Dec 2026).
 * Pure, so it is unit tested.
 */
export const ZAMBEEL_COLUMNS = [
  "order_reference_id",
  "customer_name",
  "Address",
  "delivery_city",
  "delivery_country",
  "customer_phone_number",
  "product_sku",
  "Quantity",
  "price",
  "shipping_charges",
  "Discount",
  "total_amount",
  "payment_mode",
  "your_website_product_name",
] as const;

export interface ZambeelOrderLine {
  title: string;
  quantity: number;
  unitPrice: number;
  /** Zambeel's SKU for the country and colour/size (ProductVariant.supplierVariantId). */
  zambeelSku: string | null;
}

export interface ZambeelOrder {
  orderNumber: string;
  name: string;
  line1: string;
  line2?: string | null;
  region?: string | null;
  postalCode?: string | null;
  city: string;
  /** Digits with the country code (966… / 971…), as saved at checkout. */
  phone: string | null;
  discount: number;
  total: number;
  /** True for cash on delivery: the courier collects total_amount. */
  cashOnDelivery: boolean;
  lines: ZambeelOrderLine[];
}

const cell = (v: unknown) => {
  const s = String(v ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim();
  // Spreadsheet formula injection guard, then normal CSV quoting.
  const safe = /^[=+\-@]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const amount = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/**
 * One row per item. An order with several items repeats its order_reference_id, and its amounts
 * are split so the rows add up to the order: each row's total_amount is that item's price ×
 * quantity, with the order's discount taken off the first row. Card-paid orders have
 * total_amount 0 and payment_mode "Prepaid", so the courier collects nothing.
 * Lines without a Zambeel SKU are left out and reported in `skipped`.
 */
export function buildZambeelCsv(
  chapter: GulfChapter,
  orders: ZambeelOrder[],
): { csv: string; rows: number; skipped: string[] } {
  const out = [ZAMBEEL_COLUMNS.join(",")];
  const skipped: string[] = [];
  for (const o of orders) {
    const address = [o.line1, o.line2, o.region, o.postalCode]
      .filter((x) => x && String(x).trim())
      .join(", ");
    let discountLeft = o.discount;
    for (const l of o.lines) {
      if (!l.zambeelSku) {
        skipped.push(`${o.orderNumber}: ${l.title}`);
        continue;
      }
      const lineTotal = l.unitPrice * l.quantity;
      const discount = Math.min(discountLeft, lineTotal);
      discountLeft -= discount;
      out.push(
        [
          o.orderNumber,
          o.name,
          address,
          o.city,
          chapter.zambeelCountryName,
          o.phone ?? "",
          l.zambeelSku,
          l.quantity,
          amount(l.unitPrice),
          amount(0),
          amount(discount),
          amount(o.cashOnDelivery ? lineTotal - discount : 0),
          o.cashOnDelivery ? "COD" : "Prepaid",
          l.title,
        ]
          .map(cell)
          .join(","),
      );
    }
  }
  return { csv: `${out.join("\n")}\n`, rows: out.length - 1, skipped };
}
