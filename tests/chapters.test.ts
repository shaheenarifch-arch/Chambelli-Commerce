import { describe, it, expect } from "vitest";
import {
  WAREHOUSE_CHAPTERS,
  chapterFor,
  chapterPrice,
  chapterSettings,
  normalizeChapterPostcode,
} from "../packages/pricing/src/chapters.js";
import { OPTION_MARKETS } from "../packages/pricing/src/options.js";

const MX = WAREHOUSE_CHAPTERS.MX;
const AU = WAREHOUSE_CHAPTERS.AU;
const mxEnv = { USD_TO_MXN_RATE: "18", MX_SHIPPING_ESTIMATE_MXN: "100" };
const auEnv = { USD_TO_AUD_RATE: "1.5", AU_SHIPPING_ESTIMATE_AUD: "9" };

describe("chapterFor", () => {
  it("knows Mexico and Australia and nothing else", () => {
    expect(chapterFor("MX")?.currency).toBe("MXN");
    expect(chapterFor("AU")?.currency).toBe("AUD");
    expect(chapterFor("DE")).toBeNull();
    expect(chapterFor("US")).toBeNull();
    expect(chapterFor(null)).toBeNull();
  });
});

describe("chapterSettings", () => {
  it("is null until the rate and delivery estimate are set", () => {
    expect(chapterSettings(MX, {})).toBeNull();
    expect(chapterSettings(MX, { USD_TO_MXN_RATE: "18" })).toBeNull();
    expect(chapterSettings(MX, { MX_SHIPPING_ESTIMATE_MXN: "100" })).toBeNull();
    expect(chapterSettings(AU, mxEnv)).toBeNull();
  });
  it("reads defaults: 30% margin, no tax, the chapter's minimum shelf price", () => {
    expect(chapterSettings(MX, mxEnv)).toEqual({
      rate: 18,
      shipping: 100,
      minMarginPercent: 30,
      taxPercent: 0,
      minPrice: 199,
    });
    expect(chapterSettings(AU, { ...auEnv, AU_TAX_PERCENT: "10", AU_MIN_PRICE_AUD: "20" })).toEqual(
      { rate: 1.5, shipping: 9, minMarginPercent: 30, taxPercent: 10, minPrice: 20 },
    );
  });
});

describe("chapterPrice", () => {
  it("prices Mexico in MXN for a 30% margin with delivery built in", () => {
    // $10 * 18 = MX$180 + MX$100 delivery = MX$280 / 0.70 = MX$400
    expect(chapterPrice(10, chapterSettings(MX, mxEnv)!)).toEqual({
      cost: 180,
      shipping: 100,
      price: 400,
      vat: 0,
    });
  });
  it("adds Australian GST on top when set", () => {
    // $10 * 1.5 = A$15 + A$9 = A$24 / 0.70 = A$34.29; + 10% GST = A$37.72
    const r = chapterPrice(10, chapterSettings(AU, { ...auEnv, AU_TAX_PERCENT: "10" })!)!;
    expect(r.price).toBe(37.72);
    expect((r.price - r.vat - r.cost - r.shipping) / (r.price - r.vat)).toBeGreaterThanOrEqual(0.3);
  });
  it("skips items with no usable cost", () => {
    expect(chapterPrice(0, chapterSettings(MX, mxEnv)!)).toBeNull();
  });
});

describe("normalizeChapterPostcode", () => {
  it("accepts Mexican (5 digits) and Australian (4 digits) postcodes", () => {
    expect(normalizeChapterPostcode(MX, "06600")).toBe("06600");
    expect(normalizeChapterPostcode(MX, " 64 000 ")).toBe("64000");
    expect(normalizeChapterPostcode(AU, "2000")).toBe("2000");
  });
  it("rejects invalid ones", () => {
    expect(normalizeChapterPostcode(MX, "6600")).toBeNull();
    expect(normalizeChapterPostcode(MX, "00000")).toBeNull();
    expect(normalizeChapterPostcode(AU, "20000")).toBeNull();
    expect(normalizeChapterPostcode(AU, "SW1A")).toBeNull();
  });
});

describe("OPTION_MARKETS", () => {
  it("has a Mexico and an Australia row priced like their chapter, ending .99", () => {
    const mx = OPTION_MARKETS.find((m) => m.code === "MX")!;
    const au = OPTION_MARKETS.find((m) => m.code === "AU")!;
    expect(mx.currency).toBe("MXN");
    expect(au.country).toBe("AU");
    expect(mx.holdPrices).toBe(true);
    expect(mx.price(10, {})).toBeNull();
    expect(mx.price(10, mxEnv)!.price).toBe(400.99);
  });
});
