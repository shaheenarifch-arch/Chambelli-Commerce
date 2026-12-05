import { describe, it, expect, vi, afterEach } from "vitest";
import { CJConnector, variantFromProduct } from "../packages/cj/src/index.js";
import { settingsFromEnv } from "../packages/amazon/src/rules.js";

afterEach(() => vi.restoreAllMocks());

const detail = {
  pid: "P1",
  productNameEn: "Bomber Jacket",
  variants: [
    {
      vid: "v1",
      variantSku: "CJJK1-BLACK-S",
      variantNameEn: "Black-S",
      variantSellPrice: 4.33,
      inventories: [
        { countryCode: "US", totalInventory: 6 },
        { countryCode: "CN", totalInventory: 9000 },
      ],
    },
    { vid: "v2", variantSku: "CJJK1-BLACK-M", variantSellPrice: "4.33", inventories: [] },
  ],
};

describe("variantFromProduct (CJ Product Details)", () => {
  it("finds the variant by SKU with its stock per warehouse", () => {
    expect(variantFromProduct(detail, "cjjk1-black-s")).toEqual({
      vid: "v1",
      pid: "P1",
      sku: "CJJK1-BLACK-S",
      name: "Black-S",
      image: null,
      cost: 4.33,
      stock: { US: 6, CN: 9000 },
    });
    expect(variantFromProduct(detail, "CJJK1-BLACK-M")?.stock).toEqual({});
    expect(variantFromProduct(detail, "OTHER")).toBeNull();
    expect(variantFromProduct(null, "X")).toBeNull();
  });
});

describe("CJConnector variant lookups", () => {
  const ok = (data: unknown) => new Response(JSON.stringify({ result: true, data }));

  it("uses Product Details by variant SKU", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(ok(detail));
    const v = await new CJConnector("t", "https://cj.test").variantBySku("CJJK1-BLACK-S");
    expect(String(f.mock.calls[0]![0])).toBe(
      "https://cj.test/product/query?variantSku=CJJK1-BLACK-S",
    );
    expect(v?.stock?.US).toBe(6);
  });

  it("falls back to the old variant query when Product Details refuses", async () => {
    const f = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Param error" }), { status: 400 }),
      )
      .mockResolvedValueOnce(ok([{ vid: "v1", variantSku: "CJ1", variantSellPrice: 2 }]));
    const v = await new CJConnector("t", "https://cj.test").variantBySku("CJ1");
    expect(String(f.mock.calls[1]![0])).toContain("/product/variant/query?variantSku=CJ1");
    expect(v?.cost).toBe(2);
  });

  it("shows CJ's own message when a call fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: "Product removed" }), { status: 400 }),
    );
    await expect(new CJConnector("t", "https://cj.test").productByPid("P1")).rejects.toThrow(
      "CJ_HTTP_400: Product removed",
    );
  });

  it("asks CJ for US-stocked variants only when a country is given", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(ok(detail));
    const v = await new CJConnector("t", "https://cj.test").firstVariantByPid("P1", "us");
    expect(String(f.mock.calls[0]![0])).toBe("https://cj.test/product/query?pid=P1&countryCode=US");
    expect(v?.sku).toBe("CJJK1-BLACK-S");
  });
});

describe("new Amazon listings need real US stock", () => {
  it("defaults to at least 5 units, configurable per marketplace", () => {
    expect(settingsFromEnv({}, "US").minNewListingStock).toBe(5);
    expect(
      settingsFromEnv({ AMAZON_US_MIN_NEW_LISTING_STOCK: "10" }, "US").minNewListingStock,
    ).toBe(10);
  });
});
