import { describe, it, expect, vi, afterEach } from "vitest";

process.env.REDIS_URL = "";
vi.mock("@chambelli/database", () => ({ db: {}, ProductStatus: { ACTIVE: "ACTIVE" } }));

const { carouselMaxPrice, CAROUSEL_MAX_PRICE } = await import("@chambelli/feeds");

describe("carouselMaxPrice", () => {
  afterEach(() => {
    delete process.env.CAROUSEL_MAX_PRICE_PKR;
  });

  it("keeps the plain limit for dollar-sized currencies", () => {
    for (const c of ["USD", "GBP", "EUR", "CAD", "AUD", "SAR", "AED", "MYR"])
      expect(carouselMaxPrice(c)).toBe(CAROUSEL_MAX_PRICE);
  });

  it("scales the limit for small-unit currencies so Pakistan and Mexico products show", () => {
    expect(carouselMaxPrice("PKR")).toBe(CAROUSEL_MAX_PRICE * 280);
    expect(carouselMaxPrice("MXN")).toBe(CAROUSEL_MAX_PRICE * 18);
    expect(carouselMaxPrice("PKR")).toBeGreaterThan(1809); // the PK.md example price
  });

  it("lets the server set one currency's limit", () => {
    process.env.CAROUSEL_MAX_PRICE_PKR = "50000";
    expect(carouselMaxPrice("PKR")).toBe(50000);
  });
});
