import { describe, it, expect } from "vitest";
import {
  WAREHOUSE_CHAPTERS,
  chapterFor,
  chapterPrice,
  chapterSettings,
  normalizeChapterPostcode,
  normalizeCpf,
  rupiahPrice,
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

describe("Malaysia and Indonesia (CJ China warehouse)", () => {
  const MY = WAREHOUSE_CHAPTERS.MY;
  const ID = WAREHOUSE_CHAPTERS.ID;
  it("sell from China, ship only to their own country, card only", () => {
    expect([MY.country, MY.shipTo, MY.currency, MY.paypal]).toEqual(["CN", "MY", "MYR", false]);
    expect([ID.country, ID.shipTo, ID.currency, ID.paypal]).toEqual(["CN", "ID", "IDR", false]);
    expect(MY.deliveryDays).toEqual([7, 15]);
    expect(chapterFor("ID")?.shipsFrom).toBe("China");
  });
  it("prices Malaysia in MYR ending .99", () => {
    // $10 * 4.1 = RM41 + RM25 = RM66 / 0.70 = RM94.29 -> RM94.99
    const s = chapterSettings(MY, { USD_TO_MYR_RATE: "4.1", MY_SHIPPING_ESTIMATE_MYR: "25" })!;
    expect(MY.shelfPrice(chapterPrice(10, s)!.price)).toBe(94.99);
  });
  it("prices Indonesia in whole rupiah, rounded up to …900", () => {
    // $10 * 18200 = Rp182,000 + Rp90,000 = Rp272,000 / 0.70 = Rp388,571.43 -> Rp388,900
    const s = chapterSettings(ID, { USD_TO_IDR_RATE: "18200", ID_SHIPPING_ESTIMATE_IDR: "90000" })!;
    expect(ID.shelfPrice(chapterPrice(10, s)!.price)).toBe(388900);
    expect(rupiahPrice(154321)).toBe(154900);
    expect(rupiahPrice(154950)).toBe(155900);
    expect(rupiahPrice(154900)).toBe(154900);
  });
  it("checks 5-digit postcodes", () => {
    expect(normalizeChapterPostcode(MY, "50450")).toBe("50450");
    expect(normalizeChapterPostcode(ID, "10110")).toBe("10110");
    expect(normalizeChapterPostcode(ID, "1011")).toBeNull();
  });
  it("has option-price rows", () => {
    const id = OPTION_MARKETS.find((m) => m.code === "ID")!;
    expect(id.country).toBe("CN");
    expect(
      id.price(10, { USD_TO_IDR_RATE: "18200", ID_SHIPPING_ESTIMATE_IDR: "90000" })!.price,
    ).toBe(388900);
  });
});

describe("Brazil (CJ China warehouse, docs/BR.md)", () => {
  const BR = WAREHOUSE_CHAPTERS.BR;
  it("sells from China, ships only to Brazil, card only, needs a CPF", () => {
    expect([BR.country, BR.shipTo, BR.currency, BR.paypal]).toEqual(["CN", "BR", "BRL", false]);
    expect(BR.deliveryDays).toEqual([10, 20]);
    expect(BR.taxId).toBe("CPF");
    expect(chapterFor("BR")?.lang).toBe("pt-BR");
  });
  it("prices in BRL ending .99", () => {
    // $10 * 5.7 = R$57 + R$55 = R$112 / 0.70 = R$160 -> R$160.99
    const s = chapterSettings(BR, { USD_TO_BRL_RATE: "5.7", BR_SHIPPING_ESTIMATE_BRL: "55" })!;
    expect(BR.shelfPrice(chapterPrice(10, s)!.price)).toBe(160.99);
    expect(s.minPrice).toBe(49);
  });
  it("is skipped until the rate and delivery estimate are set", () => {
    expect(chapterSettings(BR, { USD_TO_BRL_RATE: "5.7" })).toBeNull();
  });
  it("checks 8-digit CEPs and keeps them as 00000-000", () => {
    expect(normalizeChapterPostcode(BR, "01310100")).toBe("01310-100");
    expect(normalizeChapterPostcode(BR, "01310-100")).toBe("01310-100");
    expect(normalizeChapterPostcode(BR, "0131010")).toBeNull();
    expect(normalizeChapterPostcode(BR, "00000-000")).toBeNull();
  });
  it("accepts real CPFs only", () => {
    expect(normalizeCpf("529.982.247-25")).toBe("529.982.247-25");
    expect(normalizeCpf("52998224725")).toBe("529.982.247-25");
    expect(normalizeCpf("529.982.247-24")).toBeNull();
    expect(normalizeCpf("111.111.111-11")).toBeNull();
    expect(normalizeCpf("1234")).toBeNull();
  });
  it("has an option-price row", () => {
    const br = OPTION_MARKETS.find((m) => m.code === "BR")!;
    expect(br.currency).toBe("BRL");
    expect(br.price(10, { USD_TO_BRL_RATE: "5.7", BR_SHIPPING_ESTIMATE_BRL: "55" })!.price).toBe(
      160.99,
    );
  });
});
