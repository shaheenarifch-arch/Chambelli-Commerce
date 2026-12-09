import { db, Prisma, SupplierType } from "@chambelli/database";
import { computePrice } from "./math.js";

export { computePrice, ending99, holdPriceChange } from "./math.js";
export * from "./canada.js";
export * from "./uk.js";
export * from "./de.js";
export * from "./chapters.js";
export * from "./gulf.js";
export * from "./options.js";
export * from "./us.js";
export * from "./us-db.js";
export * from "./sale.js";
export * from "./sale-db.js";

export class PricingService {
  async calculate(cost: number, shipping: number, category: string, supplierType: SupplierType) {
    const rule = await db.pricingRule.findFirst({
      where: {
        active: true,
        AND: [
          { OR: [{ category: null }, { category }] },
          { OR: [{ supplierType: null }, { supplierType }] },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    const markup = Number(rule?.markupPercent ?? 35);
    const floor = Number(rule?.minimumMarginPercent ?? 15);
    return computePrice(cost, shipping, markup, floor);
  }
  async apply(variantId: string, price: number) {
    return db.productVariant.update({
      where: { id: variantId },
      data: { price: new Prisma.Decimal(price) },
    });
  }
}
