import { describe, it, expect, vi, beforeEach } from "vitest";
import type { CJConnector } from "../packages/cj/src/index.js";

const db = {
  productVariant: {
    upsert: vi.fn(async () => ({})),
    updateMany: vi.fn(async () => ({ count: 0 })),
  },
};
vi.mock("@chambelli/database", () => ({ db }));
const { isDiscontinued, syncUsVariants } = await import("../packages/cj/src/index.js");

const GONE = "CJ_API_ERROR: Product has been removed from shelves, pid:1963511727085948929";
const input = { productId: "p1", productSku: "CJ1", pid: "1", fallbackCost: 10, shipping: 5 };
const connector = (message: string) =>
  ({
    productVariantsByPid: vi.fn(async () => Promise.reject(new Error(message))),
    stockByPid: vi.fn(async () => ({ total: 7, known: false, byVid: {} })),
  }) as unknown as CJConnector;

describe("products CJ has discontinued", () => {
  beforeEach(() => vi.clearAllMocks());

  it("knows CJ's message, and nothing else, as discontinued", () => {
    expect(isDiscontinued(new Error(GONE))).toBe(true);
    for (const m of ["CJ_HTTP_429: Too Many Requests", "CJ_API_ERROR: Insufficient API points"])
      expect(isDiscontinued(new Error(m))).toBe(false);
    expect(isDiscontinued(null)).toBe(false);
  });

  it("stops the US sync for a discontinued product, even if CJ still reports stock", async () => {
    await expect(syncUsVariants(connector(GONE), input, (c) => c)).rejects.toThrow(/shelves/);
    expect(db.productVariant.upsert).not.toHaveBeenCalled();
  });

  it("keeps selling when the variant lookup fails for another reason", async () => {
    const cj = connector("CJ_HTTP_429: Too Many Requests");
    await expect(syncUsVariants(cj, input, (c) => c)).resolves.toBe(7);
  });
});
