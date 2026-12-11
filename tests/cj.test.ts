import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  CJConnector,
  parseCJPrice,
  inventoryByPidTotals,
  topCategoryIndex,
  normalizeCategory,
  sitesForCategory,
  titleFitsSite,
  applyOnlyOnSite,
  type SiteMap,
} from "../packages/cj/src/index.js";

describe("parseCJPrice", () => {
  it("handles numbers, numeric strings and ranges", () => {
    expect(parseCJPrice(4.5)).toBe(4.5);
    expect(parseCJPrice("7.25")).toBe(7.25);
    expect(parseCJPrice("1.20-3.40")).toBe(1.2);
    expect(parseCJPrice("3.40 -- 1.20")).toBe(1.2);
  });

  it("returns 0 for missing or unusable values", () => {
    expect(parseCJPrice(undefined)).toBe(0);
    expect(parseCJPrice("")).toBe(0);
    expect(parseCJPrice("N/A")).toBe(0);
    expect(parseCJPrice(Number.NaN)).toBe(0);
  });
});

describe("CJConnector", () => {
  afterEach(() => vi.unstubAllGlobals());

  const page = (n: number) => ({
    result: true,
    data: { list: Array.from({ length: n }, (_, i) => ({ pid: `p${i}`, sellPrice: "2.00" })) },
  });

  it("sends the CJ-Access-Token header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(page(1))));
    vi.stubGlobal("fetch", fetchMock);
    await new CJConnector("tok", "https://cj.test").listProducts(1, 10);
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ "CJ-Access-Token": "tok" });
  });

  it("pages until a short page and stops", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(page(2))))
      .mockResolvedValueOnce(new Response(JSON.stringify(page(2))))
      .mockResolvedValueOnce(new Response(JSON.stringify(page(1))));
    vi.stubGlobal("fetch", fetchMock);
    const pages: number[] = [];
    for await (const items of new CJConnector("tok", "https://cj.test").allProducts(2, 10, 0)) {
      pages.push(items.length);
    }
    expect(pages).toEqual([2, 2, 1]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("respects the page cap", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(page(2)))),
    );
    let count = 0;
    for await (const _ of new CJConnector("tok", "https://cj.test").allProducts(2, 3, 0)) count++;
    expect(count).toBe(3);
  });

  it("surfaces CJ API errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ result: false, message: "token expired" }))),
    );
    await expect(new CJConnector("tok", "https://cj.test").listProducts()).rejects.toThrow(
      "CJ_API_ERROR: token expired",
    );
  });
});

describe("CJ categories and site map", () => {
  afterEach(() => vi.unstubAllGlobals());

  const tree = [
    {
      categoryFirstId: "f1",
      categoryFirstName: "Pet Supplies",
      categoryFirstList: [
        {
          categorySecondId: "s1",
          categorySecondName: "Dogs",
          categorySecondList: [{ categoryId: "t1", categoryName: "Dog Toys" }],
        },
      ],
    },
    { categoryFirstName: "Home, Garden & Furniture", categoryFirstList: [] },
  ];

  it("maps every category level to its top-level name", () => {
    const index = topCategoryIndex(tree);
    expect(index.get("f1")).toBe("Pet Supplies");
    expect(index.get("s1")).toBe("Pet Supplies");
    expect(index.get("t1")).toBe("Pet Supplies");
  });

  it("matches category names loosely", () => {
    expect(normalizeCategory("Home, Garden & Furniture")).toBe(
      normalizeCategory("home garden and furniture"),
    );
  });

  it("finds the sites for a category", () => {
    const map = JSON.parse(readFileSync("config/cj-site-map.json", "utf8")) as SiteMap;
    expect(sitesForCategory(map, "Pet Supplies").map((s) => s.domain)).toEqual([
      "petscoolstuff.trade",
      "chambelli.com/eu/d/pets", // eu-pets, the chambelli.com/eu Pets source (Germany stock)
      "chambelli.com/uk/d/pets", // uk-pets, the chambelli.com/uk Pets source (UK stock)
      "chambelli.com/mx/d/pets", // mx-pets, the chambelli.com/mx Pets source (Mexico stock)
      "chambelli.com/au/d/pets", // au-pets, the chambelli.com/au Pets source (Australia stock)
      "chambelli.com/ca/d/pets", // ca-pets, the chambelli.com/ca Pets source (Canada stock)
      "chambelli.com/my/d/pets", // my-pets, the chambelli.com/my Pets source (China stock)
      "chambelli.com/id/d/pets", // id-pets, the chambelli.com/id Pets source (China stock)
      "chambelli.com/br/d/pets", // br-pets, the chambelli.com/br Pets source (China stock)
    ]);
    expect(sitesForCategory(map, "Unknown")).toEqual([]);
  });

  it("every mapped site is complete and unique", () => {
    const map = JSON.parse(readFileSync("config/cj-site-map.json", "utf8")) as SiteMap;
    const slugs = map.sites.map((s) => s.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of map.sites) {
      expect(s.cjCategories.length).toBeGreaterThan(0);
      expect(s.terms.length).toBeGreaterThan(0);
    }
  });

  it("sends search filters to CJ", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ result: true, data: { list: [] } })));
    vi.stubGlobal("fetch", fetchMock);
    await new CJConnector("tok", "https://cj.test").listProducts(1, 50, {
      productNameEn: "dog toy",
      countryCode: "US",
    });
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get("productNameEn")).toBe("dog toy");
    expect(url.searchParams.get("countryCode")).toBe("US");
  });
});

describe("website carousel site map", async () => {
  const { readFileSync } = await import("node:fs");
  const { titleFitsSite } = await import("../packages/cj/src/index.js");
  const map = JSON.parse(
    readFileSync(new URL("../config/cj-site-map.json", import.meta.url), "utf8"),
  );

  it("covers the 29 chosen sites with 20 to 50 products each", () => {
    expect(map.productsPerSite).toBe(50);
    expect(map.minProductsPerSite).toBe(20);
    // chambelli.com/eu and /uk department sources (domain chambelli.com/…) are not websites; see below.
    const sites = map.sites.filter(
      (s: { domain: string }) => !s.domain.startsWith("chambelli.com"),
    );
    const domains = sites.map((s: { domain: string }) => s.domain);
    expect(domains).toHaveLength(29);
    expect(new Set(sites.map((s: { slug: string }) => s.slug)).size).toBe(29);
    for (const d of [
      "shopdress.us",
      "firearmsafety.us",
      "medicalsupplie.com",
      "bostondaily.us",
      "ticktes.online",
    ])
      expect(domains).toContain(d);
  });

  it("keeps firearmsafety.us to safes and vaults", () => {
    const site = map.sites.find((s: { slug: string }) => s.slug === "firearmsafety");
    expect(titleFitsSite("Biometric Gun Safe for Pistols, Quick Access", site)).toBe(true);
    expect(titleFitsSite("Fireproof Document Lock Box with Key", site)).toBe(true);
    expect(titleFitsSite("Tactical Leather Holster", site)).toBe(false);
    expect(titleFitsSite("LED Desk Lamp", site)).toBe(false);
  });

  it("keeps medicalsupplie.com to everyday non-prescription supplies", () => {
    const site = map.sites.find((s: { slug: string }) => s.slug === "medicalsupplie");
    expect(titleFitsSite("Adjustable Knee Brace Support", site)).toBe(true);
    expect(titleFitsSite("Weekly Pill Organizer 7 Day", site)).toBe(true);
    expect(titleFitsSite("Disposable Syringe Needle Set", site)).toBe(false);
    expect(titleFitsSite("Makeup Brush Set", site)).toBe(false);
    // "thermometer" alone pulled in grills, distillers and weather stations (Nov 2026)
    expect(
      titleFitsSite("Digital LCD Thermometer Medical Body Temperature Mouth Underarm", site),
    ).toBe(true);
    expect(titleFitsSite("Charcoal BBQ Smoker Grill with Thermometer", site)).toBe(false);
    expect(titleFitsSite("Alcohol Still, 30L Distiller with Thermometer", site)).toBe(false);
    expect(titleFitsSite("5-in-1 Wireless Weather Station Outdoor Thermometer", site)).toBe(false);
    expect(titleFitsSite("Infrared Thermometer Gun (Not For Human)", site)).toBe(false);
    // "cane" and "compression" pulled in candy canes, rattan chairs, speaker drivers, sofas (Nov 2026)
    expect(titleFitsSite("8' Christmas Inflatable Santa Claus with Candy Cane", site)).toBe(false);
    expect(titleFitsSite("Rattan Dining Chairs with Cane Backrest", site)).toBe(false);
    expect(titleFitsSite("5Core Compression Horn Driver Tweeter 220W", site)).toBe(false);
    expect(titleFitsSite("Floor Couch, Compression Sofa Bed", site)).toBe(false);
    expect(titleFitsSite("Folding Seat Cane, 5-Level Height Adjust", site)).toBe(true);
    expect(titleFitsSite("Foldable Rollator Walker with Cane Holder", site)).toBe(true);
    expect(titleFitsSite("Graduated Compression Socks 20-30mmHg", site)).toBe(true);
  });

  it("sells the 2 UK sites from UK stock with title rules and UK plugs only", () => {
    const uk = map.sites.filter(
      (s: { market?: string; domain: string }) =>
        s.market === "UK" && !s.domain.startsWith("chambelli.com"),
    );
    expect(uk.map((s: { domain: string }) => s.domain).sort()).toEqual([
      "buybeststores.uk",
      "ezpass.uk",
    ]);
    for (const s of uk) expect(s.titleMatch.length).toBeGreaterThan(0);
    const ez = map.sites.find((s: { slug: string }) => s.slug === "ezpassuk");
    expect(ez.titleExclude).toContain("us plug");
  });

  it("sells buybeststore.com and jewllery.store from Germany stock (docs/DE.md)", () => {
    const de = map.sites.filter((s: { market?: string }) => s.market === "DE");
    expect(
      de
        .map((s: { domain: string }) => s.domain)
        .filter((d: string) => !d.startsWith("chambelli.com"))
        .sort(),
    ).toEqual(["buybeststore.com", "jewllery.store"]);
    for (const s of de) expect(s.titleMatch.length).toBeGreaterThan(0);
    const bbs = de.find((s: { slug: string }) => s.slug === "buybeststore");
    expect(bbs.titleExclude).toEqual(expect.arrayContaining(["us plug", "uk plug"]));
    expect(bbs.titleExclude).not.toContain("eu plug");
  });

  it("stocks every chambelli.com/eu department from Germany, without junk (docs/DE.md)", () => {
    const eu = map.sites.filter((s: { slug: string }) => s.slug.startsWith("eu-"));
    expect(eu).toHaveLength(12);
    const depts = JSON.parse(readFileSync("config/departments.json", "utf8"));
    for (const s of eu) {
      expect(s.market).toBe("DE");
      expect(s.domain).toMatch(/^chambelli\.com\/eu\/d\/[a-z-]+$/);
      expect(s.titleMatch.length).toBeGreaterThan(0);
      expect(s.titleExclude).toEqual(expect.arrayContaining(["manufacturer", "wholesale"]));
      // Each source is listed under exactly one department.
      const homes = depts.departments.filter((d: { sites: string[] }) => d.sites.includes(s.slug));
      expect(homes).toHaveLength(1);
    }
    const fashion = eu.find((s: { slug: string }) => s.slug === "eu-fashion");
    expect(titleFitsSite("Women's Floral Maxi Dress With Short Sleeves", fashion)).toBe(true);
    expect(titleFitsSite("Men Hoodie Casual Pullover", fashion)).toBe(true);
    expect(titleFitsSite("Dress Manufacturer Wholesale Lot", fashion)).toBe(false);
    const jew = map.sites.find((s: { slug: string }) => s.slug === "jewllery");
    expect(titleFitsSite("Wooden Paracord Jig Bracelet Manufacturer", jew)).toBe(false);
    expect(titleFitsSite("2,800 DIY Earring Accessories Jewelry Making Kit", jew)).toBe(false);
    expect(titleFitsSite("Gothic Lace Necklace Three-Piece Set", jew)).toBe(true);
  });

  it("stocks chambelli.com/uk departments from UK stock, without junk or non-UK plugs (docs/UK.md)", () => {
    const uk = map.sites.filter((s: { slug: string }) => s.slug.startsWith("uk-"));
    expect(uk).toHaveLength(12);
    const depts = JSON.parse(readFileSync("config/departments.json", "utf8"));
    for (const s of uk) {
      expect(s.market).toBe("UK");
      expect(s.domain).toMatch(/^chambelli\.com\/uk\/d\/[a-z-]+$/);
      expect(s.terms.length).toBeGreaterThan(0);
      expect(s.titleMatch.length).toBeGreaterThan(0);
      expect(s.titleExclude).toEqual(
        expect.arrayContaining(["manufacturer", "eu plug", "us plug"]),
      );
      expect(s.titleExclude).not.toContain("uk plug");
      const homes = depts.departments.filter((d: { sites: string[] }) => d.sites.includes(s.slug));
      expect(homes).toHaveLength(1);
    }
    const jew = uk.find((s: { slug: string }) => s.slug === "uk-jewelry");
    expect(titleFitsSite("Sterling Silver Heart Pendant Necklace", jew)).toBe(true);
    expect(titleFitsSite("DIY Jewelry Making Beads Kit", jew)).toBe(false);
  });

  it("gives every site-map entry its own domain (the website domain is unique)", () => {
    const domains = map.sites.map((s: { domain: string }) => s.domain);
    expect(new Set(domains).size).toBe(domains.length);
  });

  it("matches whole words only, so 'safe' no longer pulls in 'safety' items", () => {
    const fire = map.sites.find((s: { slug: string }) => s.slug === "firearmsafety");
    expect(titleFitsSite("Stainless Steel Stock Pot with Glass Lid, Dishwasher Safe", fire)).toBe(
      false,
    );
    expect(titleFitsSite("Full over Full Bunk Bed with Ladder And Safety Guard", fire)).toBe(false);
    expect(titleFitsSite("12FT Trampoline Spring Cover Safety Pad", fire)).toBe(false);
    expect(titleFitsSite("Yellow 4-Wheel Kids Pedal Go Kart", fire)).toBe(false);
    expect(titleFitsSite("Steel Wall Safes for Home, 2 Pack", fire)).toBe(true);
    expect(titleFitsSite("Electronic Shooting Earmuffs", fire)).toBe(true);

    const med = map.sites.find((s: { slug: string }) => s.slug === "medicalsupplie");
    expect(titleFitsSite("Memory Foam Pillow", med)).toBe(false); // "pill" is not "pillow"
    expect(titleFitsSite("Gold Charm Bracelet", med)).toBe(false); // "brace" is not "bracelet"
    expect(titleFitsSite("Shower Chair with Back for Seniors", med)).toBe(true);

    const biz = map.sites.find((s: { slug: string }) => s.slug === "businessbuy");
    expect(titleFitsSite("Round Iron Sign, Doorbell Malfunction Warning Plaque", biz)).toBe(false);
    expect(titleFitsSite("Thermal Laminator A4 for Office", biz)).toBe(true);
    expect(titleFitsSite("Bank Bill Counters with Counterfeit Detection", biz)).toBe(true);
  });

  it("lets sites without title rules take anything in their categories", () => {
    expect(titleFitsSite("Anything", {})).toBe(true);
  });
});

describe("CJConnector.myProducts (Added Products)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads CJ's My Product List and shapes rows like catalog items", async () => {
    const body = {
      result: true,
      data: {
        pageNumber: 1,
        content: [
          {
            productId: "2506210138111608900",
            sku: "CJYD240735801AZ",
            nameEn: "Simulation Marine Life Tiger Shark Model Children's Toy",
            bigImage: "https://cf.cjdropshipping.com/shark.jpg",
            sellPrice: "2.51",
          },
        ],
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body)));
    vi.stubGlobal("fetch", fetchMock);
    const items = await new CJConnector("tok", "https://cj.test").myProducts(1, 100);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://cj.test/product/myProduct/query?pageNum=1&pageSize=100",
    );
    expect(items).toEqual([
      {
        pid: "2506210138111608900",
        productSku: "CJYD240735801AZ",
        productNameEn: "Simulation Marine Life Tiger Shark Model Children's Toy",
        productImage: "https://cf.cjdropshipping.com/shark.jpg",
        sellPrice: "2.51",
      },
    ]);
  });

  it("finds a product's category id", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ result: true, data: { categoryId: "cat-9" } })),
        ),
    );
    expect(await new CJConnector("tok", "https://cj.test").categoryIdByPid("p1")).toBe("cat-9");
  });
});

describe("inventoryByPidTotals", () => {
  it("reads product-level US stock even when variant inventories only list CN", () => {
    const data = {
      inventories: [
        { areaId: 2, areaEn: "US Warehouse", countryCode: "US", totalInventoryNum: 264 },
        { areaId: 1, areaEn: "China Warehouse", countryCode: "CN", totalInventoryNum: "900" },
      ],
      variantInventories: [{ vid: "1", inventory: [{ countryCode: "CN", totalInventory: 10044 }] }],
    };
    expect(inventoryByPidTotals(data)).toEqual({ US: 264, CN: 900 });
  });

  it("returns nothing for empty or unexpected data", () => {
    expect(inventoryByPidTotals(null)).toEqual({});
    expect(inventoryByPidTotals({ inventories: "x" })).toEqual({});
  });
});

describe("onlyOnSite", () => {
  it("keeps shorts on shopdress only", () => {
    const map = applyOnlyOnSite({
      productsPerSite: 50,
      onlyOnSite: { shorts: "shopdress" },
      sites: [
        { slug: "shopdress", name: "S", domain: "shopdress.us", cjCategories: [], terms: [] },
        { slug: "womenstyle", name: "W", domain: "womenstyle.win", cjCategories: [], terms: [] },
      ],
    });
    const [shop, women] = map.sites;
    expect(titleFitsSite("Women's Denim Shorts", shop!)).toBe(true);
    expect(titleFitsSite("Women's Denim Shorts", women!)).toBe(false);
    expect(titleFitsSite("Short Sleeve Blouse", women!)).toBe(true);
  });
});

describe("poor-fit products stay off their sites", () => {
  const map = JSON.parse(readFileSync("config/cj-site-map.json", "utf8")) as SiteMap;
  const ex = (slug: string) => ({
    titleExclude: map.sites.find((s) => s.slug === slug)!.titleExclude,
  });
  it("takes the live misfits off and keeps fitting products", () => {
    expect(titleFitsSite("Portable Skincare Fridge", ex("drivezone"))).toBe(false);
    expect(titleFitsSite("Car Battery Jump Starter", ex("drivezone"))).toBe(true);
    expect(titleFitsSite("Lightning Rod 90,000,000* Stun Flashlight", ex("firearmsafety"))).toBe(
      false,
    );
    expect(titleFitsSite("Gun Safe Dehumidifier Rod", ex("firearmsafety"))).toBe(true);
    expect(titleFitsSite("Pink 12V Electric Go Kart for Kids", ex("outdoorsports"))).toBe(false);
    expect(titleFitsSite("7ft Lighted Artificial Christmas Tree", ex("costumescout"))).toBe(false);
    expect(titleFitsSite("Adult Santa Claus Costume Suit Set", ex("costumescout"))).toBe(true);
  });
});
