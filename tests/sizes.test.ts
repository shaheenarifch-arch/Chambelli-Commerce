import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Sizes and size charts (Shaheen, Dec 2026): one Amazon listing per product with every
 * US-stocked size under it, the CJ size chart on Amazon and on the product pages, and nothing
 * low-stock or shipped from China.
 */
const listings = new Map<string, Record<string, any>>();
const products: Array<Record<string, any>> = [];
const productUpdates: Array<Record<string, any>> = [];
const db = {
  amazonListing: {
    findUnique: vi.fn(
      async ({ where }: any) => listings.get(where.marketplace_sellerSku.sellerSku) ?? null,
    ),
    upsert: vi.fn(async ({ where, create, update }: any) => {
      const sku = where.marketplace_sellerSku.sellerSku;
      const row = listings.has(sku)
        ? { ...listings.get(sku), ...update }
        : { id: `id-${sku}`, ...create };
      listings.set(sku, row);
      return row;
    }),
    findUniqueOrThrow: vi.fn(async ({ where }: any) => {
      const row = [...listings.values()].find((l) => l.id === where.id);
      if (!row) throw new Error("not found");
      return row;
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const row = [...listings.values()].find((l) => l.id === where.id)!;
      Object.assign(row, data);
      return row;
    }),
    updateMany: vi.fn(async ({ where, data }: any) => {
      let count = 0;
      for (const l of listings.values())
        if (l.parentSku === where.parentSku && l.state !== "LIVE") {
          Object.assign(l, data);
          count++;
        }
      return { count };
    }),
  },
  product: {
    findMany: vi.fn(async () => products),
    update: vi.fn(async ({ where, data }: any) => {
      productUpdates.push({ id: where.id, ...data });
      return {};
    }),
  },
};
vi.mock("@chambelli/database", () => ({
  db,
  AmazonListingState: {
    LIVE: "LIVE",
    PROPOSED: "PROPOSED",
    APPROVED: "APPROVED",
    REJECTED: "REJECTED",
  },
  AmazonOrderStatus: {},
  ProductStatus: { ACTIVE: "ACTIVE" },
  SupplierType: { CJ: "CJ" },
  Prisma: { DbNull: "DB_NULL" },
}));

const { sizeChartFrom, sizeChartText, variantsWithStock } =
  await import("../packages/cj/src/index.js");
const {
  AmazonService,
  isParentSku,
  newListingsFile,
  settingsFromEnv,
  sizeChartBullet,
  variationLayout,
} = await import("../packages/amazon/src/index.js");
const { syncSizeCharts } = await import("../apps/worker/src/sizecharts.js");

const CJ_CHART = {
  pid: "P1",
  configured: true,
  baseVariantKey: "Size",
  countries: ["EU US"],
  sizeParams: ["Lenght", "Bust"],
  paramUnits: {},
  chartData: [
    {
      baseValue: "S",
      areaValues: [{ country: "EU US", value: "XS" }],
      paramValues: [
        { paramName: "Lenght", unitCode: "", main: "60", sub: "23.62" },
        { paramName: "Bust", unitCode: "", main: "96", sub: "37.8" },
      ],
    },
    {
      baseValue: "M",
      areaValues: [{ country: "EU US", value: "S" }],
      paramValues: [
        { paramName: "Lenght", unitCode: "", main: "62", sub: "24.41" },
        { paramName: "Bust", unitCode: "", main: "100", sub: "39.37" },
      ],
    },
  ],
};

describe("CJ size chart", () => {
  it("reads sizes and measurements in inches and cm", () => {
    const chart = sizeChartFrom(CJ_CHART)!;
    expect(chart.base).toBe("Size");
    expect(chart.params).toEqual(["Length", "Bust"]); // CJ's "Lenght" fixed for shoppers
    expect(chart.rows[0]).toEqual({
      size: "S",
      equivalents: { "EU US": "XS" },
      values: [
        { name: "Length", metric: "60", imperial: "23.62", unit: "" },
        { name: "Bust", metric: "96", imperial: "37.8", unit: "" },
      ],
    });
    expect(sizeChartText(chart)).toBe(
      "Size chart (inches / cm): S: Length 23.62 in / 60 cm, Bust 37.8 in / 96 cm; " +
        "M: Length 24.41 in / 62 cm, Bust 39.37 in / 100 cm",
    );
  });

  it("is null when CJ has no chart", () => {
    expect(sizeChartFrom({ pid: "P1", configured: false, chartData: null })).toBeNull();
    expect(sizeChartFrom(null)).toBeNull();
    expect(sizeChartText(null)).toBe("");
  });

  it("keeps the Amazon bullet under 500 characters", () => {
    expect(sizeChartBullet("short")).toBe("short");
    const long = sizeChartBullet(`Size chart: ${"S: Bust 37.8 in / 96 cm, ".repeat(40)}`);
    expect(long.length).toBeLessThanOrEqual(500);
    expect(long).toContain("full size chart in the description");
  });
});

describe("Amazon variation layout", () => {
  it("knows sizes and colours, and does not guess anything else", () => {
    expect(variationLayout(["Color", "Size"])).toEqual({
      theme: "SizeColor",
      sizeIndex: 1,
      colorIndex: 0,
    });
    expect(variationLayout(["Size"])).toEqual({ theme: "Size", sizeIndex: 0, colorIndex: -1 });
    expect(variationLayout(["Colour"])).toEqual({ theme: "Color", sizeIndex: -1, colorIndex: 0 });
    expect(variationLayout(["Style"])).toBeNull();
    expect(variationLayout(["Color", "Style"])).toBeNull();
    expect(variationLayout([])).toBeNull();
  });
});

describe("parent SKUs", () => {
  it("are recognised so report imports skip them", () => {
    expect(isParentSku("LC-P-CJJK2355068")).toBe(true);
    expect(isParentSku("LC-CJJK235506801AZ")).toBe(false);
    expect(isParentSku(null)).toBe(false);
  });
});

describe("new-listings upload file", () => {
  it("writes one parent row, then a child row per size", () => {
    const base = { bullets: ["b1"], description: "d", imageUrls: ["https://a/1.jpg"] };
    const tsv = newListingsFile([
      {
        ...base,
        sellerSku: "LC-A-S",
        title: "Coat, Black, S",
        price: 39.99,
        quantity: 8,
        parentSku: "LC-P-A",
        parentTitle: "Coat",
        variationTheme: "SizeColor",
        sizeName: "S",
        colorName: "Black",
      },
      {
        ...base,
        sellerSku: "LC-A-M",
        title: "Coat, Black, M",
        price: 39.99,
        quantity: 6,
        parentSku: "LC-P-A",
        parentTitle: "Coat",
        variationTheme: "SizeColor",
        sizeName: "M",
        colorName: "Black",
      },
      { ...base, sellerSku: "LC-LAMP", title: "Lamp", price: 24.99, quantity: 10 },
    ]);
    const [header, parent, s, m, lamp] = tsv
      .replace(/\n$/, "")
      .split("\n")
      .map((l) => l.split("\t"));
    const col = (name: string) => header!.indexOf(name);
    expect(parent![0]).toBe("LC-P-A");
    expect(parent![1]).toBe("Coat");
    expect(parent![col("price")]).toBe(""); // the parent is not for sale itself
    expect(parent![col("parent_child")]).toBe("parent");
    expect(parent![col("variation_theme")]).toBe("SizeColor");
    expect(s![col("parent_child")]).toBe("child");
    expect(s![col("parent_sku")]).toBe("LC-P-A");
    expect(s![col("relationship_type")]).toBe("Variation");
    expect([s![col("size_name")], s![col("color_name")]]).toEqual(["S", "Black"]);
    expect(m![col("size_name")]).toBe("M");
    expect(lamp![col("parent_child")]).toBe("");
  });
});

/** Product Details: Black S (US 8), Black M (US 6), Black L (US 3 = low), Black XL (China only). */
const detail = {
  pid: "P1",
  productNameEn: "Women's Bomber Jacket",
  description:
    "<p>Soft zip-up bomber jacket for daily wear.</p><p>Machine washable at 30 degrees.</p>",
  productImage: "https://img/1.jpg",
  productKeyEn: "Color-Size",
  variants: [
    {
      vid: "v1",
      variantSku: "CJJK235506801AZ",
      variantKey: "Black-S",
      variantNameEn: "Black S",
      variantSellPrice: 9,
      inventories: [{ countryCode: "US", totalInventory: 8 }],
    },
    {
      vid: "v2",
      variantSku: "CJJK235506802BY",
      variantKey: "Black-M",
      variantNameEn: "Black M",
      variantSellPrice: 9,
      inventories: [
        { countryCode: "US", totalInventory: 6 },
        { countryCode: "CN", totalInventory: 900 },
      ],
    },
    {
      vid: "v3",
      variantSku: "CJJK235506803CX",
      variantKey: "Black-L",
      variantNameEn: "Black L",
      variantSellPrice: 9,
      inventories: [{ countryCode: "US", totalInventory: 3 }],
    },
    {
      vid: "v4",
      variantSku: "CJJK235506804DW",
      variantKey: "Black-XL",
      variantNameEn: "Black XL",
      variantSellPrice: 9,
      inventories: [{ countryCode: "CN", totalInventory: 5000 }],
    },
  ],
};

describe("variants with stock (CJ Product Details)", () => {
  it("splits options and keeps stock per warehouse", () => {
    const v = variantsWithStock(detail, 2);
    expect(v.map((x) => x.values)).toEqual([
      ["Black", "S"],
      ["Black", "M"],
      ["Black", "L"],
      ["Black", "XL"],
    ]);
    expect(v[1]!.stock).toEqual({ US: 6, CN: 900 });
  });
});

describe("proposeProduct", () => {
  const US = settingsFromEnv({ AMAZON_US_SHIPPING_COST: "5" }, "US");
  const fakeCj = (chart: unknown) => ({
    productWithVariants: vi.fn(async () => {
      const { productInfo } = await import("../packages/cj/src/index.js");
      const info = productInfo(detail)!;
      return { info, variants: variantsWithStock(detail, info.optionNames.length) };
    }),
    sizeChart: vi.fn(async () => sizeChartFrom(chart)),
  });

  beforeEach(() => {
    listings.clear();
    vi.clearAllMocks();
  });

  it("lists only US sizes with 5+ units, under one parent, with the size chart", async () => {
    const cj = fakeCj(CJ_CHART);
    const r = await new AmazonService(0).proposeProduct(cj as any, US, {
      pid: "P1",
      productSku: "CJJK2355068",
      productId: "prod-1",
    });
    expect(r).toMatchObject({ ok: true, alerts: [] });
    const rows = [...listings.values()];
    // L has only 3 units, XL ships from China: both left off.
    expect(rows.map((l) => l.sellerSku)).toEqual(["LC-CJJK235506801AZ", "LC-CJJK235506802BY"]);
    for (const l of rows) {
      expect(l).toMatchObject({
        state: "PROPOSED",
        parentSku: "LC-P-CJJK2355068",
        parentTitle: "Women's Bomber Jacket",
        variationTheme: "SizeColor",
        colorName: "Black",
        productId: "prod-1",
      });
      expect(l.description).toContain("Size chart (inches / cm): S: Length 23.62 in / 60 cm");
      expect(l.bullets.at(-1)).toContain("Size chart (inches / cm)");
      expect(l.bullets.length).toBeLessThanOrEqual(5);
    }
    expect(rows.map((l) => l.sizeName)).toEqual(["S", "M"]);
    expect(rows[0]!.title).toBe("Women's Bomber Jacket, Black, S");
    expect(rows[0]!.cjStock).toBe(8);
  });

  it("flags sized items CJ has no size chart for", async () => {
    const cj = fakeCj({ configured: false });
    const r = await new AmazonService(0).proposeProduct(cj as any, US, {
      pid: "P1",
      productSku: "CJJK2355068",
    });
    expect(r.alerts).toEqual(["NO_SIZE_CHART"]);
    expect([...listings.values()].every((l) => l.alerts.includes("NO_SIZE_CHART"))).toBe(true);
  });

  it("uses a size chart already saved, without asking CJ again", async () => {
    const cj = fakeCj(null);
    await new AmazonService(0).proposeProduct(cj as any, US, {
      pid: "P1",
      productSku: "CJJK2355068",
      sizeChart: sizeChartFrom(CJ_CHART),
    });
    expect(cj.sizeChart).not.toHaveBeenCalled();
    expect([...listings.values()][0]!.description).toContain("Size chart");
  });

  it("skips products with no size stocked in the US", async () => {
    const cj = fakeCj(CJ_CHART);
    const strict = { ...US, minNewListingStock: 50 };
    const r = await new AmazonService(0).proposeProduct(cj as any, strict, {
      pid: "P1",
      productSku: "CJJK2355068",
    });
    expect(r).toMatchObject({ ok: false, reason: "NOT_ENOUGH_STOCK" });
    expect(listings.size).toBe(0);
  });

  it("approves or rejects all sizes of a product together", async () => {
    const cj = fakeCj(CJ_CHART);
    const amazon = new AmazonService(0);
    const r = await amazon.proposeProduct(cj as any, US, { pid: "P1", productSku: "CJJK2355068" });
    await amazon.setProposalState(r.ids[0]!, "APPROVED");
    expect([...listings.values()].map((l) => l.state)).toEqual(["APPROVED", "APPROVED"]);
    await amazon.setProposalState(r.ids[1]!, "REJECTED");
    expect([...listings.values()].map((l) => l.state)).toEqual(["REJECTED", "REJECTED"]);
  });
});

describe("syncSizeCharts", () => {
  beforeEach(() => {
    products.length = 0;
    productUpdates.length = 0;
    vi.clearAllMocks();
  });

  it("saves CJ's chart for products with several sizes, and null when CJ has none", async () => {
    const p = (id: string, variants: number) => ({
      id,
      sku: `CJ${id}`,
      supplierProducts: [{ supplierProductId: `pid-${id}` }],
      _count: { variants },
    });
    products.push(p("1", 4), p("2", 3), p("3", 1));
    const cj = {
      sizeChart: vi.fn(async (pid: string) => (pid === "pid-1" ? sizeChartFrom(CJ_CHART) : null)),
    };
    const r = await syncSizeCharts(cj, {}, async () => {});
    expect(r).toEqual({ checked: 2, found: 1, failed: 0 }); // one-size product 3 skipped
    expect(productUpdates[0]).toMatchObject({ id: "1", sizeChart: { base: "Size" } });
    expect(productUpdates[1]).toMatchObject({ id: "2", sizeChart: "DB_NULL" });
    expect(productUpdates.every((u) => u.sizeChartCheckedAt instanceof Date)).toBe(true);
  });
});
