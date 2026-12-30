import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

process.env.REDIS_URL = "";

const rows: unknown[] = [];
let liveSaleRow: unknown = null;
const db = {
  productAssignment: { findMany: vi.fn(async () => rows) },
  sale: { findFirst: vi.fn(async () => liveSaleRow) },
};
vi.mock("@chambelli/database", () => ({
  db,
  ProductStatus: { ACTIVE: "ACTIVE" },
}));

const {
  resolveDepartment,
  cachedCatalogSite,
  getCatalog,
  clearCatalogCache,
  loadDepartmentMap,
  refreshCatalog,
  warmCatalogs,
} = await import("../apps/api/src/catalog.js");

const deptMap = JSON.parse(readFileSync("config/departments.json", "utf8"));
const siteMap = JSON.parse(readFileSync("config/cj-site-map.json", "utf8"));
// Saudi Arabia / UAE department sources come from Zambeel (docs/SA-AE.md).
const zambeelMap = JSON.parse(readFileSync("config/zambeel-map.json", "utf8"));

describe("config/departments.json", () => {
  it("has 16 departments with unique slugs and a valid fallback", () => {
    const slugs = deptMap.departments.map((d: { slug: string }) => d.slug);
    expect(slugs).toHaveLength(16);
    expect(new Set(slugs).size).toBe(16);
    expect(slugs).toContain(deptMap.fallback);
  });

  it("lists only real carousel sites, each in at most one department", () => {
    const known = new Set(
      [...siteMap.sites, ...zambeelMap.sites].map((s: { slug: string }) => s.slug),
    );
    const seen = new Set<string>();
    for (const d of deptMap.departments)
      for (const s of d.sites) {
        expect(known.has(s), `unknown site ${s}`).toBe(true);
        expect(seen.has(s), `site ${s} in two departments`).toBe(false);
        seen.add(s);
      }
  });
});

describe("resolveDepartment", () => {
  it("uses the carousel site first", () => {
    expect(resolveDepartment(["medicalsupplie"], "Home, Garden & Furniture", deptMap)).toBe(
      "health",
    );
    expect(resolveDepartment(["shopdress"], "", deptMap)).toBe("fashion");
    expect(resolveDepartment(["lensloop"], "", deptMap)).toBe("jewelry-eyewear");
  });

  it("falls back to the CJ category for mixed sites", () => {
    expect(resolveDepartment(["coupondepots"], "Pet Supplies", deptMap)).toBe("pets");
    expect(resolveDepartment(["bostondaily"], "consumer electronics", deptMap)).toBe(
      "electronics-office",
    );
  });

  it("uses the fallback when nothing matches", () => {
    expect(resolveDepartment(["coupondepots"], "uncategorized", deptMap)).toBe("home");
  });

  it("sends Islamic and Muslim products to Islamic Art by title, before the site", () => {
    const t = (title: string, site = "chambelli") =>
      resolveDepartment([site], "Home, Garden & Furniture", deptMap, title);
    expect(t("CIFbuy Elegant Bismillah Islamic Metal Wall Art")).toBe("islamic-art");
    expect(t("Islamic Quran Wall Art Oil Painting Muslim Arabic Calligraphy Poster")).toBe(
      "islamic-art",
    );
    expect(t("Crystal Tasbih Prayer Beads", "jewllery")).toBe("islamic-art");
    expect(t("Ramadan Countdown Calendar")).toBe("islamic-art");
    // Whole words only: no match inside other words.
    expect(t("Islander Beach Towel")).toBe("home");
    expect(t("Five Piece Crescent Moon Wall Art")).toBe("home");
  });

  it("sorts Germany products by marketKeywords without changing other markets", () => {
    const de = (title: string) =>
      resolveDepartment(["buybeststore"], "uncategorized", deptMap, title, "DE");
    expect(de("20000mAh Power Bank 45W Fast Charging")).toBe("electronics-office");
    expect(de("8 Inch Cordless Chainsaw With 2 Batteries 21V")).toBe("outdoor");
    expect(de("Men Beard Trimmer Hair Trimmer Cutting Electric")).toBe("hair-beauty");
    expect(de("Modern Sideboard Storage Cabinet With Drawer")).toBe("home");
    // Same title in the US shop: still decided by the site, as before.
    expect(
      resolveDepartment(["buybeststore"], "uncategorized", deptMap, "20000mAh Power Bank", "US"),
    ).toBe("home");
    // Global keywords still come first.
    expect(de("Islamic Wall Art Christmas Edition")).toBe("islamic-art");
  });

  it("files each chambelli.com/eu source under its department", () => {
    expect(resolveDepartment(["eu-fashion"], "uncategorized", deptMap)).toBe("fashion");
    expect(resolveDepartment(["eu-pets"], "uncategorized", deptMap)).toBe("pets");
    expect(resolveDepartment(["eu-travel"], "uncategorized", deptMap)).toBe("travel");
  });
});

const row = (
  productId: string,
  site: string,
  opts: {
    category?: string;
    price?: number;
    compareAtPrice?: number;
    score?: number;
    title?: string;
  } = {},
) => ({
  productId,
  website: { slug: site },
  product: {
    id: productId,
    slug: `slug-${productId}`,
    title: opts.title ?? `Product ${productId}`,
    imageUrl: `https://cf.cjdropshipping.com/${productId}.jpg`,
    category: opts.category ?? "uncategorized",
    variants: [
      {
        price: opts.price ?? 19.99,
        compareAtPrice: opts.compareAtPrice ?? null,
        currency: "USD",
      },
    ],
    score: { finalScore: opts.score ?? 0 },
  },
});

describe("getCatalog", () => {
  beforeEach(() => {
    clearCatalogCache();
    rows.length = 0;
    liveSaleRow = null;
    db.productAssignment.findMany.mockClear();
  });

  it("lists each product once, in its department, best score first", async () => {
    rows.push(
      row("a", "coupondepots", { category: "Pet Supplies", score: 1 }),
      row("b", "medicalsupplie", { score: 5 }),
      row("a", "petscoolstuff", { category: "Pet Supplies", score: 1 }),
      row("c", "drivezone", { score: 3, title: "Car Seat Cover (TikTok, temu pick-up)" }),
    );
    const cat = await getCatalog("us");
    expect(cat.currency).toBe("USD");
    expect(cat.productPath).toBe("us");
    expect(cat.products.map((p) => p.id)).toEqual(["b", "c", "a"]);
    const a = cat.products.find((p) => p.id === "a")!;
    expect(a.department).toBe("pets");
    // Linked through the site that matches its department.
    expect(a.site).toBe("petscoolstuff");
    // Product pages name this same site in their chambelli.com canonical address.
    expect(cachedCatalogSite("US", a.slug)).toBe("petscoolstuff");
    expect(cachedCatalogSite("US", "not-listed")).toBeNull();
    // Supplier shipping notes never reach shoppers.
    expect(cat.products.find((p) => p.id === "c")!.title).not.toMatch(/temu/i);
    expect(cat.departments.find((d) => d.slug === "health")!.count).toBe(1);
    expect(cat.departments.find((d) => d.slug === "fashion")!.count).toBe(0);
    expect(cat.departments).toHaveLength(16);
  });

  it("puts sale products in a Christmas Sale department, listed first, while a sale runs", async () => {
    liveSaleRow = { name: "Christmas Sale", endsAt: new Date("2027-01-02T04:59:59Z") };
    rows.push(
      row("s", "shopdress", { price: 17.99, compareAtPrice: 21.99, score: 2 }),
      row("r", "shopdress", { price: 21.99, score: 1 }),
    );
    const cat = await getCatalog("us");
    expect(cat.departments[0]).toEqual({
      slug: "christmas-sale",
      name: "🎄 Christmas Sale",
      count: 1,
    });
    expect(cat.products.find((p) => p.id === "s")!.department).toBe("christmas-sale");
    // Still sold through its usual site, and the other product stays in Fashion.
    expect(cat.products.find((p) => p.id === "s")!.site).toBe("shopdress");
    expect(cat.products.find((p) => p.id === "r")!.department).toBe("fashion");
    expect(cat.sale).toEqual({ name: "Christmas Sale", endsAt: "2027-01-02T04:59:59.000Z" });
  });

  it("shows no sale department and no banner when no sale runs", async () => {
    rows.push(row("s", "shopdress", { price: 17.99, compareAtPrice: 21.99 }));
    const cat = await getCatalog("us");
    expect(cat.departments.some((d) => d.slug === "christmas-sale")).toBe(false);
    expect(cat.products[0]!.department).toBe("fashion");
    expect(cat.sale).toBeNull();
  });

  it("asks the database for the market's own currency and market", async () => {
    await getCatalog("eu");
    const arg = db.productAssignment.findMany.mock.calls[0]![0] as {
      where: { website: { market: string }; product: { variants: { some: { currency: string } } } };
    };
    expect(arg.where.website.market).toBe("DE");
    expect(arg.where.product.variants.some.currency).toBe("EUR");
  });

  it("caches a market for a while", async () => {
    await getCatalog("uk");
    await getCatalog("uk");
    expect(db.productAssignment.findMany).toHaveBeenCalledTimes(1);
  });

  it("loads the department map from config", async () => {
    const m = await loadDepartmentMap();
    expect(m.departments.length).toBe(16);
  });
});

describe("catalog cache: no shopper waits for a rebuild", () => {
  beforeEach(() => {
    vi.useRealTimers();
    clearCatalogCache();
    rows.length = 0;
    liveSaleRow = null;
    db.productAssignment.findMany.mockClear();
  });

  it("serves an old copy at once and rebuilds it in the background", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    rows.push(row("a", "shopdress", { score: 1 }));
    const first = await getCatalog("us");
    vi.setSystemTime(Date.now() + 11 * 60 * 1000); // older than 10 minutes
    rows.push(row("b", "shopdress", { score: 2 }));
    const stale = await getCatalog("us");
    expect(stale).toBe(first); // the old copy, straight away
    await refreshCatalog("us"); // let the background build finish
    expect(db.productAssignment.findMany).toHaveBeenCalledTimes(2); // only one rebuild ran
    const fresh = await getCatalog("us");
    expect(fresh.products.map((p) => p.id)).toEqual(["b", "a"]);
    vi.useRealTimers();
  });

  it("runs only one build per market when many shoppers arrive together", async () => {
    rows.push(row("a", "shopdress"));
    const all = await Promise.all([getCatalog("ca"), getCatalog("ca"), getCatalog("ca")]);
    expect(db.productAssignment.findMany).toHaveBeenCalledTimes(1);
    expect(all[0]).toBe(all[2]);
  });

  it("keeps the old copy when a background rebuild fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    rows.push(row("a", "shopdress"));
    const first = await getCatalog("us");
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    db.productAssignment.findMany.mockRejectedValueOnce(new Error("db down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await getCatalog("us")).toBe(first);
    await new Promise((r) => setTimeout(r, 0));
    expect(err).toHaveBeenCalled();
    err.mockRestore();
    vi.useRealTimers();
  });

  it("warms every market", async () => {
    await warmCatalogs();
    const markets = db.productAssignment.findMany.mock.calls.map(
      (c) => (c[0] as { where: { website: { market: string } } }).where.website.market,
    );
    expect(markets.sort()).toEqual([
      "AE",
      "AU",
      "BR",
      "CA",
      "DE",
      "ID",
      "MX",
      "MY",
      "PK",
      "SA",
      "UK",
      "US",
    ]);
  });
});
