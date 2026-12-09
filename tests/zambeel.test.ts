import { describe, it, expect } from "vitest";
import {
  GULF_CHAPTERS,
  gulfFor,
  gulfPrice,
  gulfSettings,
  gulfShelfPrice,
  normalizeGulfPhone,
} from "../packages/pricing/src/gulf.js";
import {
  countryVariants,
  hasWord,
  plainDescription,
  sellable,
  zambeelBlockReason,
  zambeelOptionNames,
  zambeelSiteFor,
  zambeelVariantOptions,
  type ZambeelMap,
  type ZambeelProduct,
} from "../apps/worker/src/zambeel-rules.js";
import { buildZambeelCsv, ZAMBEEL_COLUMNS } from "../apps/api/src/zambeel.js";
import mapJson from "../config/zambeel-map.json";

const SA = GULF_CHAPTERS.SA;
const AE = GULF_CHAPTERS.AE;
const map = mapJson as unknown as ZambeelMap;

describe("gulfFor", () => {
  it("knows Saudi Arabia and the UAE and nothing else", () => {
    expect(gulfFor("SA")?.currency).toBe("SAR");
    expect(gulfFor("AE")?.currency).toBe("AED");
    expect(gulfFor("US")).toBeNull();
    expect(gulfFor("MX")).toBeNull();
    expect(gulfFor(undefined)).toBeNull();
  });
});

describe("gulf pricing", () => {
  it("defaults to Zambeel's delivery cost and a 40% margin", () => {
    expect(gulfSettings(AE, {})).toEqual({
      shipping: 20,
      minMarginPercent: 40,
      taxPercent: 0,
      minPrice: 29,
    });
    expect(gulfSettings(SA, {}).shipping).toBe(26);
  });

  it("reads the server settings and ignores bad ones", () => {
    const s = gulfSettings(SA, {
      SA_SHIPPING_ESTIMATE_SAR: "30",
      SA_MIN_MARGIN_PERCENT: "35",
      SA_TAX_PERCENT: "15",
      SA_MIN_PRICE_SAR: "",
    });
    expect(s).toEqual({ shipping: 30, minMarginPercent: 35, taxPercent: 15, minPrice: 29 });
    expect(gulfSettings(SA, { SA_MIN_MARGIN_PERCENT: "95", SA_TAX_PERCENT: "-1" })).toMatchObject({
      minMarginPercent: 40,
      taxPercent: 0,
    });
  });

  it("prices the AED 15 towel at AED 59 (15 + 20 delivery at 40%)", () => {
    expect(gulfPrice(15, gulfSettings(AE, {}))).toEqual({
      cost: 15,
      shipping: 20,
      price: 59,
      vat: 0,
    });
  });

  it("adds VAT before rounding to a shelf price", () => {
    const p = gulfPrice(50, gulfSettings(SA, { SA_TAX_PERCENT: "15" }))!;
    // (50 + 26) / 0.6 = 126.67, + 15% = 145.67 → SAR 149
    expect(p.price).toBe(149);
    expect(p.vat).toBeCloseTo(19.43, 2);
  });

  it("refuses price-on-request items", () => {
    expect(gulfPrice(0, gulfSettings(AE, {}))).toBeNull();
    expect(gulfPrice(Number.NaN, gulfSettings(AE, {}))).toBeNull();
  });

  it("rounds up to a whole number ending in 9", () => {
    expect(gulfShelfPrice(58.34)).toBe(59);
    expect(gulfShelfPrice(59)).toBe(59);
    expect(gulfShelfPrice(59.01)).toBe(69);
    expect(gulfShelfPrice(60)).toBe(69);
    expect(gulfShelfPrice(120)).toBe(129);
  });
});

describe("normalizeGulfPhone", () => {
  it("accepts the usual ways of writing a UAE mobile", () => {
    for (const v of [
      "050 123 4567",
      "0501234567",
      "+971 50 123 4567",
      "00971501234567",
      "501234567",
    ])
      expect(normalizeGulfPhone(AE, v)).toBe("971501234567");
  });
  it("accepts a Saudi mobile", () => {
    expect(normalizeGulfPhone(SA, "055-123-4567")).toBe("966551234567");
    expect(normalizeGulfPhone(SA, "+966 55 123 4567")).toBe("966551234567");
  });
  it("refuses landlines, other countries and junk", () => {
    expect(normalizeGulfPhone(AE, "04 123 4567")).toBeNull();
    expect(normalizeGulfPhone(AE, "+966 55 123 4567")).toBeNull();
    expect(normalizeGulfPhone(SA, "abc")).toBeNull();
    expect(normalizeGulfPhone(SA, "")).toBeNull();
  });
});

const product = (over: Partial<ZambeelProduct> = {}): ZambeelProduct => ({
  id: 1,
  title: "Exfoliating Shower Towel",
  handle: "exfoliating-shower-towel",
  product_type: "Health & Beauty",
  tags: ["UAE", "KSA"],
  options: [
    { name: "Country where you want to sell? (Price & SKU Code Varies)", position: 1, values: [] },
    { name: "Variant for Color", position: 2, values: ["Black", "Pink"] },
  ],
  variants: [
    {
      id: 11,
      option1: "UAE",
      option2: "Black",
      sku: "BEAS-BLK-GF-ZAM",
      price: "15.00",
      available: true,
    },
    {
      id: 12,
      option1: "UAE",
      option2: "Pink",
      sku: "BEAS-PNK-GF-ZAM",
      price: "0.00",
      available: false,
    },
    {
      id: 13,
      option1: "KSA",
      option2: "Black",
      sku: "BEAS-BLK-ZAM-KSA",
      price: "18.00",
      available: true,
    },
  ],
  ...over,
});

describe("Zambeel product rules", () => {
  it("keeps an ordinary product", () => {
    expect(zambeelBlockReason(product(), map)).toBeNull();
  });
  it("skips China shipping, supplements, health claims and likely fakes", () => {
    expect(zambeelBlockReason(product({ tags: ["UAE", "China"] }), map)).toBe("ships from China");
    expect(zambeelBlockReason(product({ tags: ["China"] }), map, true)).toBeNull();
    expect(zambeelBlockReason(product({ product_type: "Supplement" }), map)).toMatch(/type/);
    expect(zambeelBlockReason(product({ title: "Sumifun Hemorrhoid Relief Cream" }), map)).toMatch(
      /word/,
    );
    expect(
      zambeelBlockReason(product({ title: "OceAura - GLP-1 Weight Management Patches" }), map),
    ).toMatch(/word/);
    expect(zambeelBlockReason(product({ title: "Patek Philippe Geneve Watch" }), map)).toMatch(
      /brand/,
    );
  });
  it("matches whole words only", () => {
    expect(hasWord("Secure phone holder", "cure")).toBe(false);
    expect(hasWord("Acne cure gel", "cure")).toBe(true);
    expect(hasWord("Coach seat cover", "coach")).toBe(true);
    expect(hasWord("Stunning lamp", "stun")).toBe(false);
  });
  it("sends each product type to its department in the right market", () => {
    expect(zambeelSiteFor("Fashion", "SA", map.sites)?.slug).toBe("sa-fashion");
    expect(zambeelSiteFor("Mobile & Computer Accessories & Wearables", "AE", map.sites)?.slug).toBe(
      "ae-electronics",
    );
    expect(zambeelSiteFor("Toys & Games & Babies", "AE", map.sites)?.slug).toBe("ae-toys");
    expect(zambeelSiteFor("Car Accessories", "SA", map.sites)?.slug).toBe("sa-auto");
    expect(zambeelSiteFor("", "SA", map.sites)).toBeNull();
    expect(zambeelSiteFor("Something else", "SA", map.sites)).toBeNull();
  });
  it("every department source points at a chambelli.com department", () => {
    for (const s of map.sites) {
      expect(["SA", "AE"]).toContain(s.market);
      expect(s.domain).toMatch(new RegExp(`^chambelli\\.com/${s.market.toLowerCase()}/d/`));
    }
  });
  it("takes only this country's sellable variants and their own options", () => {
    const p = product();
    const ae = countryVariants(p, AE);
    expect(ae.map((v) => v.id)).toEqual([11, 12]);
    expect(ae.filter(sellable).map((v) => v.id)).toEqual([11]);
    expect(countryVariants(p, SA).map((v) => v.id)).toEqual([13]);
    expect(zambeelVariantOptions(ae[0]!)).toEqual(["Black"]);
    expect(zambeelOptionNames(p)).toEqual(["Color"]);
  });
  it("turns Zambeel's HTML description into plain text", () => {
    expect(plainDescription("<h2>Description</h2><p>Soft &amp; <b>gentle</b></p>")).toBe(
      "Description\nSoft & gentle",
    );
    expect(plainDescription("")).toBeNull();
  });
});

describe("Zambeel order file", () => {
  const order = {
    orderNumber: "CH-1001",
    name: "Ahmed Al Saud",
    line1: "King Fahd Rd, Villa 3",
    line2: null,
    region: "Al Olaya",
    postalCode: "12271",
    city: "Riyadh",
    phone: "966551234567",
    discount: 5,
    total: 153,
    cashOnDelivery: true,
    lines: [
      { title: "Shower Towel", quantity: 2, unitPrice: 59, zambeelSku: "BEAS-BLK-ZAM-KSA" },
      { title: "Phone Case", quantity: 1, unitPrice: 40, zambeelSku: "PRPC-N-MAW-ZAM-KSA" },
      { title: "Old item", quantity: 1, unitPrice: 10, zambeelSku: null },
    ],
  };

  it("uses Zambeel's columns and splits the order so the rows add up", () => {
    const f = buildZambeelCsv(SA, [order]);
    const lines = f.csv.trim().split("\n");
    expect(lines[0]).toBe(ZAMBEEL_COLUMNS.join(","));
    expect(f.rows).toBe(2);
    expect(f.skipped).toEqual(["CH-1001: Old item"]);
    expect(lines[1]).toBe(
      'CH-1001,Ahmed Al Saud,"King Fahd Rd, Villa 3, Al Olaya, 12271",Riyadh,Saudi Arabia,966551234567,BEAS-BLK-ZAM-KSA,2,59.00,0.00,5.00,113.00,COD,Shower Towel',
    );
    expect(lines[2]).toContain(",PRPC-N-MAW-ZAM-KSA,1,40.00,0.00,0.00,40.00,COD,Phone Case");
  });

  it("collects nothing for card-paid orders", () => {
    const f = buildZambeelCsv(AE, [{ ...order, cashOnDelivery: false }]);
    expect(f.csv).toContain(",United Arab Emirates,");
    expect(f.csv).toContain(",0.00,Prepaid,");
    expect(f.csv).not.toContain(",COD,");
  });

  it("guards against spreadsheet formulas in customer text", () => {
    const f = buildZambeelCsv(AE, [{ ...order, name: "=HYPERLINK(1)" }]);
    expect(f.csv).toContain(",'=HYPERLINK(1),");
  });
});
