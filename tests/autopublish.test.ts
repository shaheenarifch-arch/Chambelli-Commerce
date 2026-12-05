import { describe, it, expect, vi, beforeEach } from "vitest";
import { addedProductStore, type SiteMap } from "../packages/cj/src/index.js";

/**
 * CJ "Added Products" go live straight away (Shaheen, Dec 2026): clothing on shopdress.us,
 * everything else on chambelli.com only; priced at the 30% margin; drafted for Love and Care.
 */
const state = {
  products: [] as Array<Record<string, any>>,
  assignments: [] as Array<Record<string, any>>,
  variants: new Map<string, Record<string, any>>(),
  status: new Map<string, string>(),
  listings: [] as Array<Record<string, any>>,
};
const db = {
  product: {
    findMany: vi.fn(async () => state.products),
    update: vi.fn(async ({ where, data }: any) => {
      if (data.status) state.status.set(where.id, data.status);
      return {};
    }),
  },
  website: {
    upsert: vi.fn(async ({ create }: any) => ({ id: "w-chambelli", ...create })),
    findUnique: vi.fn(async ({ where }: any) =>
      where.slug === "shopdress" ? { id: "w-shopdress", slug: "shopdress" } : null,
    ),
  },
  productAssignment: {
    createMany: vi.fn(async ({ data }: any) => {
      state.assignments.push(...data);
      return { count: data.length };
    }),
  },
  productVariant: {
    upsert: vi.fn(async ({ where, create, update }: any) => {
      const v = state.variants.get(where.sku) ? { ...create, ...update } : create;
      state.variants.set(where.sku, v);
      return v;
    }),
    updateMany: vi.fn(async ({ where }: any) => {
      for (const [sku, v] of state.variants)
        if (!where.sku.notIn.includes(sku)) state.variants.set(sku, { ...v, active: false });
      return { count: 0 };
    }),
  },
  amazonListing: {
    findMany: vi.fn(async () => state.listings),
    update: vi.fn(async ({ where, data }: any) => {
      const l = state.listings.find((x) => x.id === where.id)!;
      Object.assign(l, data);
      return l;
    }),
  },
};
vi.mock("@chambelli/database", () => ({
  db,
  ProductStatus: { DRAFT: "DRAFT", ACTIVE: "ACTIVE", OUT_OF_STOCK: "OUT_OF_STOCK" },
  SupplierType: { CJ: "CJ" },
  AmazonListingState: {
    LIVE: "LIVE",
    PROPOSED: "PROPOSED",
    APPROVED: "APPROVED",
    REJECTED: "REJECTED",
  },
  AmazonOrderStatus: {},
  Prisma: {},
}));
const propose = vi.fn();
const setProposalState = vi.fn(async (id: string, s: string) => {
  state.listings.find((l) => l.id === id)!.state = s;
});
vi.mock("@chambelli/amazon", () => ({
  AmazonService: class {
    propose = propose;
    setProposalState = setProposalState;
  },
  settingsFromEnv: () => ({ marketplace: "US" }),
}));

const { publishAddedProducts, draftAddedForAmazon, usSitePrice, amazonPriceFits } =
  await import("../apps/worker/src/autopublish.js");

const map: SiteMap = {
  productsPerSite: 50,
  onlyOnSite: { shorts: "shopdress" },
  sites: [
    {
      slug: "shopdress",
      name: "ShopDress",
      domain: "shopdress.us",
      cjCategories: ["Women's Clothing"],
      terms: [],
    },
    { slug: "petscoolstuff", name: "Pets", domain: "p", cjCategories: ["Pet Supplies"], terms: [] },
  ],
};

const product = (id: string, title: string, category: string, extra: Record<string, any> = {}) => ({
  id,
  sku: `CJ${id}`,
  title,
  category,
  status: "DRAFT",
  supplierProducts: [{ supplierProductId: `pid-${id}`, supplierPrice: "10.00" }],
  variants: [],
  assignments: [],
  ...extra,
});

/** CJ fake: the given priced variants and US stock (total, and per variant when known). */
const fakeCj = (total: number, variants: any[] = [], byVid?: Record<string, number>) => ({
  productVariantsByPid: vi.fn(async () => variants),
  stockByPid: vi.fn(async () => ({ total, known: !!byVid, byVid: byVid ?? {} })),
});

beforeEach(() => {
  state.products = [];
  state.assignments = [];
  state.variants.clear();
  state.status.clear();
  state.listings = [];
  vi.clearAllMocks();
  process.env.SITE_US_SHIPPING_COST = "5";
});

describe("addedProductStore", () => {
  it("sends clothing to shopdress.us and everything else to chambelli.com", () => {
    expect(addedProductStore(map, { title: "Summer Dress", category: "Women's Clothing" })).toBe(
      "shopdress",
    );
    expect(addedProductStore(map, { title: "Polo Shirt", category: "Men's Clothing" })).toBe(
      "shopdress",
    );
    expect(addedProductStore(map, { title: "Cargo Shorts", category: "Sports & Outdoors" })).toBe(
      "shopdress",
    );
    expect(addedProductStore(map, { title: "Pet Bed", category: "Pet Supplies" })).toBe(
      "chambelli",
    );
    expect(addedProductStore(map, { title: "Lamp", category: "uncategorized" })).toBe("chambelli");
  });
});

describe("publishAddedProducts", () => {
  it("puts products live on shopdress.us / chambelli.com only, priced at 30% margin", async () => {
    state.products = [
      product("1", "Summer Dress", "Women's Clothing"),
      product("2", "Pet Bed", "Pet Supplies"),
    ];
    const cj = fakeCj(7);
    await publishAddedProducts(cj as any, map);
    expect(state.assignments.map((a) => [a.productId, a.websiteId])).toEqual([
      ["1", "w-shopdress"],
      ["2", "w-chambelli"],
    ]);
    expect(state.variants.get("CJ1-US")).toMatchObject({
      price: usSitePrice(10, 5),
      quantity: 7,
      currency: "USD",
    });
    expect(state.status.get("1")).toBe("ACTIVE");
    expect(state.status.get("2")).toBe("ACTIVE");
  });

  it("shows a product with no CJ US stock as sold out", async () => {
    state.products = [product("1", "Summer Dress", "Women's Clothing")];
    await publishAddedProducts(fakeCj(0) as any, map);
    expect(state.status.get("1")).toBe("OUT_OF_STOCK");
  });

  it("leaves live products alone until CJ's cost changes, then reprices them", async () => {
    const live = (cost: string) =>
      product("1", "Summer Dress", "Women's Clothing", {
        status: "ACTIVE",
        assignments: [{ websiteId: "w-shopdress" }],
        variants: [{ cost, shippingCost: "5", active: true }],
      });
    const cj = fakeCj(3);
    state.products = [live("10.00")];
    await publishAddedProducts(cj as any, map);
    expect(cj.stockByPid).not.toHaveBeenCalled();
    expect(db.productAssignment.createMany).not.toHaveBeenCalled();

    state.products = [live("8.00")]; // CJ's cost is now 10.00 (supplierPrice)
    await publishAddedProducts(cj as any, map);
    expect(state.variants.get("CJ1-US")).toMatchObject({ cost: 10, price: usSitePrice(10, 5) });
  });

  it("gives each CJ size/colour its own option, price, photo and stock", async () => {
    state.products = [product("1", "Knit Cardigan", "Women's Clothing")];
    state.variants.set("CJ1-US", { name: "Ships from US", active: true }); // old single option
    const v = (vid: string, key: string, cost: number) => ({
      vid,
      sku: `CJ1-${key}`,
      cost,
      image: `https://img/${key}.jpg`,
      options: key.split("-"),
    });
    const cj = fakeCj(9, [v("v1", "Red-M", 10), v("v2", "Red-L", 12)], { v1: 9, v2: 0 });
    await publishAddedProducts(cj as any, map);
    expect(state.variants.get("CJ1-Red-M-US")).toMatchObject({
      name: "Red / M",
      price: usSitePrice(10, 5),
      quantity: 9,
      supplierVariantId: "v1",
      imageUrl: "https://img/Red-M.jpg",
      active: true,
    });
    expect(state.variants.get("CJ1-Red-L-US")).toMatchObject({
      name: "Red / L",
      price: usSitePrice(12, 5),
      quantity: 0,
    });
    expect(state.variants.get("CJ1-US")?.active).toBe(false);
    expect(state.status.get("1")).toBe("ACTIVE");
  });

  it("does nothing until the site shipping cost is set", async () => {
    delete process.env.SITE_US_SHIPPING_COST;
    state.products = [product("1", "Summer Dress", "Women's Clothing")];
    await publishAddedProducts(fakeCj(0) as any, map);
    expect(db.productAssignment.createMany).not.toHaveBeenCalled();
  });
});

describe("draftAddedForAmazon", () => {
  it("drafts only products not on Amazon yet and approves $20-99 prices", async () => {
    state.products = [
      product("1", "Summer Dress", "Women's Clothing"),
      product("2", "Pet Bed", "Pet Supplies"),
      product("3", "Lamp", "Home"),
    ];
    state.listings = [{ id: "old", cjSku: "CJ3-White", productId: null, state: "LIVE" }];
    propose.mockImplementation(async (_cj: unknown, _s: unknown, [sku]: string[]) => {
      const id = `l-${sku}`;
      state.listings.push({
        id,
        cjSku: sku,
        state: "PROPOSED",
        price: sku === "CJ1-A" ? "34.99" : "149.99",
      });
      return [{ cjSku: sku, ok: true, id }];
    });
    const cj = {
      firstVariantByPid: vi.fn(async (pid: string) => ({ sku: `CJ${pid.slice(4)}-A` })),
    };
    await draftAddedForAmazon(cj as any);
    expect(propose).toHaveBeenCalledTimes(2); // CJ3 is already on Amazon
    expect(state.listings.find((l) => l.id === "l-CJ1-A")).toMatchObject({
      state: "APPROVED",
      productId: "1",
    });
    expect(state.listings.find((l) => l.id === "l-CJ2-A")?.state).toBe("PROPOSED"); // $149.99
  }, 15000);

  it("drafts several-size items but leaves them for you to approve", async () => {
    state.products = [
      product("4", "Bomber Jacket", "Women's Clothing", { _count: { variants: 5 } }),
    ];
    state.listings = [];
    propose.mockImplementation(async (_cj: unknown, _s: unknown, [sku]: string[]) => {
      state.listings.push({ id: `l-${sku}`, cjSku: sku, state: "PROPOSED", price: "34.99" });
      return [{ cjSku: sku, ok: true, id: `l-${sku}` }];
    });
    const cj = { firstVariantByPid: vi.fn(async () => ({ sku: "CJ4-S" })) };
    await draftAddedForAmazon(cj as any);
    expect(cj.firstVariantByPid).toHaveBeenCalledWith("pid-4", "US"); // US warehouse only
    expect(state.listings.find((l) => l.id === "l-CJ4-S")?.state).toBe("PROPOSED");
  }, 15000);

  it("knows the approval price range", () => {
    expect(amazonPriceFits(19.99)).toBe(false);
    expect(amazonPriceFits(20)).toBe(true);
    expect(amazonPriceFits(99)).toBe(true);
    expect(amazonPriceFits(null)).toBe(false);
  });
});
