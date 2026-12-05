import { describe, it, expect } from "vitest";
import {
  allProductVariants,
  variantOptions,
  variantStockByVidIn,
  usVariantRows,
} from "../packages/cj/src/index.js";

/** CJ sizes/colours become their own options on the US product page (Shaheen, Dec 2026). */
describe("CJ sizes and colours", () => {
  it("reads option values from the CJ variant key", () => {
    expect(variantOptions("Red-M")).toEqual(["Red", "M"]);
    expect(variantOptions("Light Blue - XL")).toEqual(["Light Blue", "XL"]);
    expect(variantOptions("", "Black")).toEqual(["Black"]);
    expect(variantOptions(null)).toEqual([]);
  });

  it("keeps every priced variant with its key, photo and cost", () => {
    const rows = allProductVariants([
      {
        vid: "v1",
        variantSku: "CJ1-Red-M",
        variantKey: "Red-M",
        variantSellPrice: "10.5",
        variantImage: "a.jpg",
      },
      { vid: "v2", variantSku: "CJ1-Red-L", variantKey: "Red-L", variantSellPrice: 0 },
      { bad: true },
    ]);
    expect(rows).toEqual([
      {
        vid: "v1",
        pid: null,
        sku: "CJ1-Red-M",
        name: "",
        image: "a.jpg",
        cost: 10.5,
        options: ["Red", "M"],
      },
    ]);
  });

  it("reads per-variant US stock, and says when CJ gave none", () => {
    const data = {
      inventories: [{ countryCode: "US", totalInventoryNum: 12 }],
      variantInventories: [
        {
          vid: "v1",
          inventory: [
            { countryCode: "US", totalInventory: 9 },
            { countryCode: "CN", totalInventory: 500 },
          ],
        },
        { vid: "v2", inventory: [{ countryCode: "CN", totalInventory: 40 }] },
      ],
    };
    expect(variantStockByVidIn(data, "US")).toEqual({ known: true, byVid: { v1: 9, v2: 0 } });
    expect(variantStockByVidIn({ inventories: [] }, "US")).toEqual({ known: false, byVid: {} });
  });

  it("keeps one 'Ships from US' option for a product with a single variant", () => {
    const rows = usVariantRows(
      { productSku: "CJ9", fallbackCost: 8 },
      [
        {
          vid: "v1",
          pid: null,
          sku: "CJ9-Black",
          name: "",
          image: null,
          cost: 7,
          options: ["Black"],
        },
      ],
      { total: 4, known: false, byVid: {} },
      (c) => c * 2,
    );
    expect(rows).toEqual([
      {
        sku: "CJ9-US",
        name: "Ships from US",
        cost: 7,
        price: 14,
        quantity: 4,
        supplierVariantId: "v1",
        imageUrl: null,
      },
    ]);
  });

  it("uses the product's US total for each size when CJ has no per-size figures", () => {
    const v = (vid: string, key: string) => ({
      vid,
      pid: null,
      sku: `CJ1-${key}`,
      name: "",
      image: null,
      cost: 10,
      options: key.split("-"),
    });
    const rows = usVariantRows(
      { productSku: "CJ1", fallbackCost: 10 },
      [v("v1", "Red-M"), v("v2", "Red-L")],
      { total: 6, known: false, byVid: {} },
      (c) => c,
    );
    expect(rows.map((r) => [r.sku, r.name, r.quantity])).toEqual([
      ["CJ1-Red-M-US", "Red / M", 6],
      ["CJ1-Red-L-US", "Red / L", 6],
    ]);
  });
});
