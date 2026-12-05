import { describe, it, expect } from "vitest";
import { relatedProducts, titleWords } from "../apps/api/src/related.js";
import type { CatalogProduct } from "../apps/api/src/catalog.js";

/** "You may also like": same department only, most alike first (Dec 2026). */
const p = (slug: string, title: string, department: string): CatalogProduct => ({
  id: slug,
  slug,
  title,
  imageUrl: null,
  price: 10,
  compareAtPrice: null,
  currency: "USD",
  department,
  site: "chambelli",
});

const catalog = [
  p("beanie", "Hongse knitted beanie hat", "fashion"),
  p("wall-art", "1 PC Elegant Arabic-style Islamic metal wall art, Muslim gifts", "islamic-art"),
  p("tent", "Outsunny 10 x 20 canopy tent", "outdoor"),
  p("prayer-mat", "Soft prayer mat for Muslim prayer", "islamic-art"),
  p("calligraphy", "Islamic calligraphy metal wall art Ayatul Kursi", "islamic-art"),
  p("quran-stand", "Wooden Quran stand", "islamic-art"),
];

describe("relatedProducts", () => {
  it("never mixes in other departments", () => {
    const out = relatedProducts(catalog, "wall-art").map((x) => x.slug);
    expect(out).not.toContain("beanie");
    expect(out).not.toContain("tent");
    expect(out).toHaveLength(3);
  });

  it("puts the most alike first, then keeps catalog order", () => {
    expect(relatedProducts(catalog, "wall-art").map((x) => x.slug)).toEqual([
      "calligraphy", // islamic, metal, wall, art
      "prayer-mat", // muslim
      "quran-stand",
    ]);
  });

  it("returns nothing for a product not in the catalog, and respects the limit", () => {
    expect(relatedProducts(catalog, "missing")).toEqual([]);
    expect(relatedProducts(catalog, "wall-art", 1)).toHaveLength(1);
  });

  it("ignores filler words and plurals", () => {
    expect([...titleWords("2 PCS Women's Fashion Beanies for gifts")]).toEqual(["beanie"]);
  });
});
