import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { giftGroup, pickGifts, regularPrice, salePrices } from "../packages/pricing/src/sale.js";

// The regular share is 30% after the US 5% launch offer (us.ts); these tests run after it.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-04-01T12:00:00Z"));
});
afterAll(() => vi.useRealTimers());

describe("salePrices (Christmas sale, 15% share instead of 30%)", () => {
  it("halves the share: $10 cost + $5 shipping goes from $21.99 to $17.99", () => {
    expect(salePrices(10, 5, 15)).toEqual({ regular: 21.99, sale: 17.99 });
  });

  it("regular price matches what the daily CJ sync sets (30% share, .99 ending)", () => {
    expect(regularPrice(10, 5)).toBe(21.99);
    expect(salePrices(10, 5, 15)!.regular).toBe(regularPrice(10, 5));
  });

  it("never sells below cost: the sale price still keeps a 15% share", () => {
    for (const cost of [0.5, 3.2, 12, 47.8, 199]) {
      const p = salePrices(cost, 5, 15);
      if (!p) continue;
      expect(p.sale * 0.85).toBeGreaterThanOrEqual(cost + 5 - 0.01);
    }
  });

  it("gives no sale when it wouldn't be cheaper, or when the cost is missing", () => {
    expect(salePrices(0, 5, 15)).toBeNull();
    expect(salePrices(10, 5, 30)).toBeNull();
  });
});

describe("pickGifts", () => {
  const c = (id: string, title: string, department = "fashion", score = 1) => ({
    id,
    title,
    department,
    score,
  });

  it("sorts products into gift groups by title first, then department", () => {
    expect(giftGroup(c("1", "Gold Plated Necklace"))).toBe("jewelry");
    expect(giftGroup(c("2", "Women's Knit Cardigan Sweater"))).toBe("winter");
    expect(giftGroup(c("3", "Toddler Girls Party Dress"))).toBe("kids");
    expect(giftGroup(c("4", "Hair Oil", "hair-beauty"))).toBe("beauty");
    expect(giftGroup(c("5", "Cotton Sheet Set", "bed-bath"))).toBe("home");
    expect(giftGroup(c("6", "Car Phone Mount", "auto"))).toBeNull();
  });

  it("spreads picks across groups, best score first, and stops at the limit", () => {
    const list = [
      ...Array.from({ length: 20 }, (_, i) => c(`j${i}`, "Silver Bracelet", "fashion", 100 - i)),
      c("w1", "Winter Puffer Jacket", "fashion", 5),
      c("k1", "Kids Toy Car Set", "fashion", 4),
      c("x1", "Car Phone Mount", "auto", 999),
    ];
    const picks = pickGifts(list, 5);
    expect(picks).toHaveLength(5);
    expect(picks.map((p) => p.id)).toEqual(["j0", "w1", "k1", "j1", "j2"]);
    expect(picks.some((p) => p.id === "x1")).toBe(false);
  });

  it("never picks the same product twice", () => {
    const picks = pickGifts([c("a", "Kids Winter Coat")], 50);
    expect(picks).toEqual([{ id: "a", group: "winter" }]);
  });
});
