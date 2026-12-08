import { describe, it, expect, vi, beforeEach } from "vitest";

/** In-memory stand-in for the few tables the sale touches. */
type V = {
  id: string;
  productId: string;
  cost: number;
  shippingCost: number;
  price: number;
  compareAtPrice: number | null;
  currency: string;
  warehouse: string;
  active: boolean;
};
const state = {
  sales: [] as Array<Record<string, unknown>>,
  items: [] as Array<{ saleId: string; productId: string; included: boolean }>,
  variants: [] as V[],
};
const inList = (val: string, cond: unknown) =>
  cond === undefined || (typeof cond === "object" && cond && "in" in cond)
    ? cond === undefined || (cond as { in: string[] }).in.includes(val)
    : val === cond;

const db = {
  sale: {
    findFirst: vi.fn(async () => {
      const now = Date.now();
      return (
        state.sales.find((s) => s.live && !s.endedAt && (s.endsAt as Date).getTime() > now) ?? null
      );
    }),
    findMany: vi.fn(async ({ where }: { where: { endsAt: { lte: Date } } }) =>
      state.sales
        .filter((s) => s.live && !s.endedAt && (s.endsAt as Date) <= where.endsAt.lte)
        .map((s) => ({ ...s, items: state.items.filter((i) => i.saleId === s.id) })),
    ),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: object }) =>
      Object.assign(
        state.sales.find((s) => s.id === where.id)!,
        data,
      ),
    ),
  },
  saleItem: {
    findMany: vi.fn(
      async ({ where }: { where: { saleId: string; productId?: { in: string[] } } }) =>
        state.items.filter(
          (i) => i.saleId === where.saleId && inList(i.productId, where.productId),
        ),
    ),
  },
  productVariant: {
    findMany: vi.fn(async ({ where }: { where: Partial<V> & { productId?: { in: string[] } } }) =>
      state.variants.filter(
        (v) =>
          (!where.productId || where.productId.in.includes(v.productId)) &&
          (where.compareAtPrice === undefined || v.compareAtPrice === where.compareAtPrice) &&
          v.currency === where.currency &&
          v.warehouse === where.warehouse &&
          (where.active === undefined || v.active === where.active),
      ),
    ),
    update: vi.fn(
      async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const v = state.variants.find((x) => x.id === where.id)!;
        for (const [k, val] of Object.entries(data))
          (v as Record<string, unknown>)[k] = val === null ? null : Number(val);
        return v;
      },
    ),
  },
};
vi.mock("@chambelli/database", () => ({
  db,
  Prisma: { Decimal: class extends Number {} },
}));

const { applySale, endDueSales, runSales } = await import("../packages/pricing/src/sale-db.js");
const { applyUsShare } = await import("../packages/pricing/src/us-db.js");

/** The 30% tests run after the US 5% launch offer (ends Mar 8, 2027); launch tests set their own time. */
const AFTER_LAUNCH = new Date("2027-04-01T12:00:00Z");
const IN_LAUNCH = new Date("2026-12-10T12:00:00Z");

const variant = (id: string, productId: string, cost: number, extra: Partial<V> = {}): V => ({
  id,
  productId,
  cost,
  shippingCost: 5,
  price: 21.99,
  compareAtPrice: null,
  currency: "USD",
  warehouse: "US",
  active: true,
  ...extra,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AFTER_LAUNCH);
  state.sales = [
    {
      id: "xmas",
      live: true,
      endedAt: null,
      marginPercent: 15,
      endsAt: new Date(Date.now() + 86_400_000),
      name: "Christmas Sale",
    },
  ];
  state.items = [
    { saleId: "xmas", productId: "p1", included: true },
    { saleId: "xmas", productId: "p2", included: false },
  ];
  state.variants = [
    variant("v1", "p1", 10),
    variant("v2", "p2", 10),
    variant("v3", "p3", 10), // not in the sale
    variant("gb", "p1", 10, { currency: "GBP", warehouse: "GB", price: 19.99 }),
  ];
});

describe("applySale", () => {
  it("puts ticked US products on sale with the regular price crossed out", async () => {
    expect(await applySale()).toBe(1);
    expect(state.variants[0]).toMatchObject({ price: 17.99, compareAtPrice: 21.99 });
  });

  it("leaves unticked, unpicked and non-US options alone", async () => {
    await applySale();
    expect(state.variants[1]).toMatchObject({ price: 21.99, compareAtPrice: null });
    expect(state.variants[2]).toMatchObject({ price: 21.99, compareAtPrice: null });
    expect(state.variants[3]).toMatchObject({ price: 19.99, compareAtPrice: null });
  });

  it("is safe to run again (hourly): nothing changes the second time", async () => {
    await applySale();
    expect(await applySale()).toBe(0);
    expect(state.variants[0]).toMatchObject({ price: 17.99, compareAtPrice: 21.99 });
  });

  it("re-applies after the daily CJ sync rewrites the regular price", async () => {
    await applySale();
    Object.assign(state.variants[0]!, { price: 21.99, cost: 12 }); // sync: new cost, full price
    await applySale(["p1"]);
    // 12 + 5 at 15% share = 20.00 -> 20.99; regular at 30% = 24.29 -> 24.99
    expect(state.variants[0]).toMatchObject({ price: 20.99, compareAtPrice: 24.99 });
  });

  it("puts a product taken out of a live sale back to full price", async () => {
    await applySale();
    state.items[0]!.included = false;
    await applySale(["p1"]);
    expect(state.variants[0]).toMatchObject({ price: 21.99, compareAtPrice: null });
  });

  it("does nothing when no sale is live", async () => {
    state.sales[0]!.live = false;
    expect(await applySale()).toBe(0);
    expect(state.variants[0]!.price).toBe(21.99);
  });
});

describe("ending the sale", () => {
  it("puts every price back once the end time has passed, and marks it ended", async () => {
    await applySale();
    state.sales[0]!.endsAt = new Date(Date.now() - 1000);
    const r = await runSales();
    expect(r).toEqual({ applied: 0, restored: 1 });
    expect(state.variants[0]).toMatchObject({ price: 21.99, compareAtPrice: null });
    expect(state.sales[0]!.endedAt).toBeInstanceOf(Date);
  });

  it("does not end a sale early", async () => {
    await applySale();
    expect(await endDueSales()).toBe(0);
    expect(state.variants[0]!.price).toBe(17.99);
  });
});

describe("US 5% launch offer (until Mar 8, 2027)", () => {
  it("sets every US option to the 5% price, leaving other markets alone", async () => {
    vi.setSystemTime(IN_LAUNCH);
    expect(await applyUsShare()).toBe(3);
    expect(state.variants.slice(0, 3).map((v) => v.price)).toEqual([15.99, 15.99, 15.99]);
    expect(state.variants[3]!.price).toBe(19.99); // GBP untouched
    expect(await applyUsShare()).toBe(0); // hourly re-run changes nothing
  });

  it("goes back to 30% by itself after the offer ends", async () => {
    vi.setSystemTime(IN_LAUNCH);
    await applyUsShare();
    vi.setSystemTime(AFTER_LAUNCH);
    expect(await applyUsShare()).toBe(3);
    expect(state.variants[0]!.price).toBe(21.99);
  });

  it("a sale product sells at the lower 5% price, with no crossed-out price", async () => {
    await applySale(); // on sale at 15% before the offer
    expect(state.variants[0]).toMatchObject({ price: 17.99, compareAtPrice: 21.99 });
    vi.setSystemTime(IN_LAUNCH);
    expect(await applySale()).toBe(1);
    expect(state.variants[0]).toMatchObject({ price: 15.99, compareAtPrice: null });
  });

  it("leaves options on a sale to the sale", async () => {
    state.variants[0]!.compareAtPrice = 21.99;
    state.variants[0]!.price = 17.99;
    vi.setSystemTime(IN_LAUNCH);
    await applyUsShare();
    expect(state.variants[0]!.price).toBe(17.99);
  });
});
