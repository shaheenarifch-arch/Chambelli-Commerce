import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  allVariants,
  optionNames,
  optionValues,
  variantStockByVid,
} from "../packages/cj/src/index.js";
import { OPTION_MARKETS, optionLabel } from "../packages/pricing/src/options.js";
import { ukPrice } from "../packages/pricing/src/uk.js";
import { ending99 } from "../packages/pricing/src/math.js";

// US prices here use the regular 30% share, i.e. after the US 5% launch offer (pricing/us.ts).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-04-01T12:00:00Z"));
});

/**
 * Options sync (Dec 2026): every CJ colour/size is its own variant in each market, with its own
 * CJ variant id, price and warehouse stock. Help: docs/VARIANTS.md
 */

type V = Record<string, any>;
const state = { products: [] as V[], variants: [] as V[], productUpdates: [] as V[] };
let nextId = 1;
const db = {
  product: {
    findMany: vi.fn(async () =>
      state.products.map((p) => ({
        ...p,
        variants: state.variants.filter((v) => v.productId === p.id),
      })),
    ),
    update: vi.fn(async ({ where, data }: any) => {
      const p = state.products.find((x) => x.id === where.id)!;
      Object.assign(p, data);
      state.productUpdates.push({ id: where.id, ...data });
      return p;
    }),
  },
  productVariant: {
    create: vi.fn(async ({ data }: any) => {
      const v = {
        id: `v${nextId++}`,
        safetyBuffer: 0,
        pendingPrice: null,
        pendingPriceAt: null,
        declinedPrice: null,
        compareAtPrice: null,
        ...data,
      };
      state.variants.push(v);
      return v;
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const v = state.variants.find((x) => x.id === where.id)!;
      Object.assign(v, data);
      return v;
    }),
    updateMany: vi.fn(async ({ where, data }: any) => {
      const hit = state.variants.filter((v) => where.id.in.includes(v.id));
      hit.forEach((v) => Object.assign(v, data));
      return { count: hit.length };
    }),
  },
};
vi.mock("@chambelli/database", () => ({
  db,
  ProductStatus: { DRAFT: "DRAFT", ACTIVE: "ACTIVE", OUT_OF_STOCK: "OUT_OF_STOCK" },
  SupplierType: { CJ: "CJ" },
  Prisma: {},
}));

const { syncOptions } = await import("../apps/worker/src/options.js");

const opt = (sku: string, vid: string, cost: number, values: string[]) => ({
  vid,
  pid: "pid1",
  sku,
  name: values.join(" "),
  image: `https://img/${sku}.jpg`,
  cost,
  values,
});

function cjMock(over: Partial<Record<string, any>> = {}) {
  return {
    productByPid: vi.fn(async () => ({
      title: "T",
      description: null,
      images: [],
      optionNames: ["Color", "Size"],
    })),
    variantsByPid: vi.fn(async () => [
      opt("CJAB1-Red-M", "a", 10, ["Red", "M"]),
      opt("CJAB1-Red-L", "b", 12, ["Red", "L"]),
      opt("CJAB1-Blue-M", "c", 10, ["Blue", "M"]),
    ]),
    // CJ lists only China for the variants, though the product has US stock.
    inventoryByPid: vi.fn(async () => ({
      totals: { US: 30, CN: 900 },
      byVid: { a: { CN: 300 }, b: { CN: 300 }, c: { CN: 300 } },
    })),
    stockBySku: vi.fn(
      async (sku: string) =>
        ({ "CJAB1-Red-M": { US: 20 }, "CJAB1-Red-L": { US: 0 }, "CJAB1-Blue-M": { US: 10 } })[
          sku
        ] ?? {},
    ),
    ...over,
  } as any;
}

const US_ENV = { SITE_US_SHIPPING_COST: "5" };
const noSleep = async () => {};

function seed(extra: V = {}) {
  state.products = [
    {
      id: "p1",
      sku: "CJAB1",
      status: "ACTIVE",
      hasOptions: false,
      optionNames: [],
      variantsSyncedAt: null,
      supplierProducts: [{ supplierProductId: "pid1" }],
      ...extra,
    },
  ];
  state.variants = [
    {
      id: "base-us",
      productId: "p1",
      sku: "CJAB1-US",
      name: "Ships from US",
      price: 21.99,
      compareAtPrice: null,
      currency: "USD",
      warehouse: "US",
      quantity: 30,
      active: true,
      cjVid: null,
      safetyBuffer: 0,
    },
  ];
  state.productUpdates = [];
}

beforeEach(() => {
  vi.clearAllMocks();
  nextId = 1;
  seed();
});

describe("CJ option parsing", () => {
  it("splits variantKey into values matching the option names", () => {
    expect(optionValues("Red-L", "Red L", 2)).toEqual(["Red", "L"]);
    expect(optionValues("Red-L-XL", "x", 2)).toEqual(["Red-L-XL"]); // can't split cleanly
    expect(optionValues(null, "Gold", 1)).toEqual(["Gold"]);
    expect(optionNames("Color-Size")).toEqual(["Color", "Size"]);
    expect(optionNames(null)).toEqual([]);
  });

  it("keeps priced, distinct variants only", () => {
    const rows = allVariants(
      [
        {
          vid: "1",
          variantSku: "S1",
          variantKey: "Red-M",
          variantNameEn: "Red M",
          variantSellPrice: "3.5",
        },
        { vid: "2", variantSku: "S1", variantKey: "Red-M", variantSellPrice: 3.5 }, // duplicate SKU
        { vid: "3", variantSku: "S3", variantKey: "Blue-M", variantSellPrice: 0 }, // no price
        { vid: "4", variantSku: "", variantSellPrice: 2 }, // no SKU
      ],
      2,
    );
    expect(rows.map((r) => [r.vid, r.values])).toEqual([["1", ["Red", "M"]]]);
  });

  it("reads per-variant stock and keeps listed zeros", () => {
    const s = variantStockByVid({
      variantInventories: [
        {
          vid: "1",
          inventory: [
            { countryCode: "us", totalInventory: "7" },
            { countryCode: "GB", totalInventory: 0 },
          ],
        },
      ],
    });
    expect(s).toEqual({ "1": { US: 7, GB: 0 } });
    expect(variantStockByVid(null)).toEqual({});
  });
});

describe("option prices per market", () => {
  it("uses each market's existing rule", () => {
    const us = OPTION_MARKETS.find((m) => m.code === "US")!;
    expect(us.price(10, US_ENV)?.price).toBe(21.99); // (10+5)/0.7 = 21.43 -> 21.99
    expect(us.price(10, {})).toBeNull(); // US shipping not set
    const uk = OPTION_MARKETS.find((m) => m.code === "UK")!;
    const env = { USD_TO_GBP_RATE: "0.8", UK_SHIPPING_ESTIMATE_GBP: "4" };
    expect(uk.price(10, env)?.price).toBe(ending99(ukPrice(10, 4, 0.8, 30, 0)!.price));
    expect(optionLabel(["Red", "L"])).toBe("Red / L");
  });
});

describe("syncOptions", () => {
  it("makes every colour/size its own variant with its own price and US stock", async () => {
    const cj = cjMock();
    const r = await syncOptions(cj, US_ENV, noSleep);
    expect(r.withOptions).toBe(1);
    const opts = state.variants.filter((v) => v.cjVid);
    expect(opts.map((v) => [v.sku, v.name, v.price, v.quantity, v.position])).toEqual([
      ["CJAB1-Red-M-US", "Red / M", 21.99, 20, 0],
      ["CJAB1-Red-L-US", "Red / L", 24.99, 0, 1], // (12+5)/0.7 = 24.29 -> 24.99
      ["CJAB1-Blue-M-US", "Blue / M", 21.99, 10, 2],
    ]);
    expect(opts[0]).toMatchObject({
      cjVid: "a",
      cjSku: "CJAB1-Red-M",
      options: ["Red", "M"],
      currency: "USD",
      warehouse: "US",
    });
    // US was missing from CJ's per-variant list, so each SKU was asked.
    expect(cj.stockBySku).toHaveBeenCalledTimes(3);
    // The old "Ships from US" variant is switched off; the product knows its option names.
    expect(state.variants.find((v) => v.id === "base-us")!.active).toBe(false);
    expect(state.products[0]).toMatchObject({
      hasOptions: true,
      optionNames: ["Color", "Size"],
      status: "ACTIVE",
    });
  });

  it("marks the product out of stock when no option has stock", async () => {
    const cj = cjMock({ stockBySku: vi.fn(async () => ({ US: 0 })) });
    await syncOptions(cj, US_ENV, noSleep);
    expect(state.products[0]!.status).toBe("OUT_OF_STOCK");
  });

  it("switches off an option CJ stopped selling", async () => {
    await syncOptions(cjMock(), US_ENV, noSleep);
    const cj = cjMock({
      variantsByPid: vi.fn(async () => [
        opt("CJAB1-Red-M", "a", 10, ["Red", "M"]),
        opt("CJAB1-Red-L", "b", 12, ["Red", "L"]),
      ]),
    });
    await syncOptions(cj, US_ENV, noSleep);
    expect(state.variants.find((v) => v.sku === "CJAB1-Blue-M-US")!.active).toBe(false);
    expect(state.variants.filter((v) => v.cjVid && v.active)).toHaveLength(2);
    // Second run reuses the saved option names instead of asking CJ again.
    expect(cj.productByPid).not.toHaveBeenCalled();
  });

  it("holds UK price changes for your OK", async () => {
    const env = { ...US_ENV, USD_TO_GBP_RATE: "0.8", UK_SHIPPING_ESTIMATE_GBP: "4" };
    state.variants.push({
      id: "base-uk",
      productId: "p1",
      sku: "CJAB1-UK",
      price: 17.99,
      currency: "GBP",
      warehouse: "GB",
      quantity: 5,
      active: true,
      cjVid: null,
      safetyBuffer: 0,
    });
    const cj = cjMock({
      inventoryByPid: vi.fn(async () => ({
        totals: { US: 30, GB: 9 },
        byVid: { a: { US: 5, GB: 3 }, b: { US: 5, GB: 3 }, c: { US: 5, GB: 3 } },
      })),
    });
    await syncOptions(cj, env, noSleep);
    const ukRedM = state.variants.find((v) => v.sku === "CJAB1-Red-M-UK")!;
    expect(ukRedM).toMatchObject({ currency: "GBP", warehouse: "GB", quantity: 3 });
    const first = ukRedM.price;
    expect(cj.stockBySku).not.toHaveBeenCalled(); // every country was in CJ's list

    // CJ cost goes up: the UK price waits, the US price follows.
    const dearer = cjMock({
      inventoryByPid: cj.inventoryByPid,
      variantsByPid: vi.fn(async () => [
        opt("CJAB1-Red-M", "a", 14, ["Red", "M"]),
        opt("CJAB1-Red-L", "b", 12, ["Red", "L"]),
        opt("CJAB1-Blue-M", "c", 10, ["Blue", "M"]),
      ]),
    });
    await syncOptions(dearer, env, noSleep);
    expect(ukRedM.price).toBe(first);
    expect(ukRedM.pendingPrice).toBeGreaterThan(first);
    expect(state.variants.find((v) => v.sku === "CJAB1-Red-M-US")!.price).toBe(27.99); // 19/0.7
  });

  it("keeps a single-option product as one variant and remembers its CJ SKU", async () => {
    const cj = cjMock({ variantsByPid: vi.fn(async () => [opt("CJAB1-One", "z", 10, ["One"])]) });
    const r = await syncOptions(cj, US_ENV, noSleep);
    expect(r.single).toBe(1);
    expect(state.variants.find((v) => v.id === "base-us")).toMatchObject({
      active: true,
      cjSku: "CJAB1-One",
      cjVid: null,
    });
    expect(state.products[0]!.hasOptions).toBe(false);
    expect(cj.inventoryByPid).not.toHaveBeenCalled();
    // Re-checked weekly, not every run.
    await syncOptions(cj, US_ENV, noSleep);
    expect(cj.variantsByPid).toHaveBeenCalledTimes(1);
  });

  it("brings the single variant back when CJ drops to one option", async () => {
    await syncOptions(cjMock(), US_ENV, noSleep);
    await syncOptions(
      cjMock({ variantsByPid: vi.fn(async () => [opt("CJAB1-Red-M", "a", 10, ["Red", "M"])]) }),
      US_ENV,
      noSleep,
    );
    expect(state.variants.filter((v) => v.cjVid && v.active)).toHaveLength(0);
    expect(state.variants.find((v) => v.id === "base-us")!.active).toBe(true);
    expect(state.products[0]!.hasOptions).toBe(false);
  });

  it("stops at the CJ call limit and leaves the rest for the next run", async () => {
    const r = await syncOptions(cjMock(), { ...US_ENV, OPTIONS_MAX_CJ_CALLS: "10" }, noSleep);
    // 3 calls (names, variants, stock) + 3 per-SKU stock calls = 6, fits in 10.
    expect(r.withOptions).toBe(1);
    seed();
    const r2 = await syncOptions(
      cjMock({
        stockBySku: vi.fn(async () => ({ US: 1 })),
        variantsByPid: vi.fn(async () =>
          Array.from({ length: 12 }, (_, i) => opt(`CJAB1-S${i}`, `v${i}`, 10, [`S${i}`])),
        ),
      }),
      { ...US_ENV, OPTIONS_MAX_CJ_CALLS: "10" },
      noSleep,
    );
    expect(r2.skippedBudget).toBe(1);
    expect(state.variants.filter((v) => v.cjVid)).toHaveLength(0); // nothing half-written
    expect(state.variants.find((v) => v.id === "base-us")!.active).toBe(true);
  });

  it("does nothing until a market has its pricing settings", async () => {
    const cj = cjMock();
    const r = await syncOptions(cj, {}, noSleep);
    expect(r.checked).toBe(0);
    expect(cj.variantsByPid).not.toHaveBeenCalled();
  });
});
