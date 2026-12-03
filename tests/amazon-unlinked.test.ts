import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Listings Chambelli can't order from CJ must never keep selling on Amazon
 * (an order for LC-OX-0124 came in with no CJ product behind it, Dec 2026).
 */
const listings: Array<Record<string, unknown>> = [];
const db = {
  amazonListing: {
    findMany: vi.fn(async () => listings),
    findUnique: vi.fn(
      async ({ where }: { where: { marketplace_sellerSku: { sellerSku: string } } }) =>
        listings.find((l) => l.sellerSku === where.marketplace_sellerSku.sellerSku) ?? null,
    ),
    findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
      const l = listings.find((x) => x.id === where.id);
      if (!l) throw new Error("not found");
      return l;
    }),
    update: vi.fn(async ({ data }: { data: unknown }) => data),
    create: vi.fn(async ({ data }: { data: unknown }) => data),
    updateMany: vi.fn(async ({ where }: { where: { sellerSku: string } }) => ({
      count: listings.some((l) => l.sellerSku === where.sellerSku) ? 1 : 0,
    })),
  },
};
vi.mock("@chambelli/database", () => ({
  db,
  AmazonListingState: {
    LIVE: "LIVE",
    PROPOSED: "PROPOSED",
    APPROVED: "APPROVED",
    REJECTED: "REJECTED",
  },
  AmazonOrderStatus: {},
  Prisma: {},
}));

const { AmazonService } = await import("../packages/amazon/src/index.js");
const amazon = new AmazonService(0);

const live = (
  sellerSku: string,
  cjSku: string | null,
  quantity: number,
  targetQuantity: number | null,
) => ({
  id: sellerSku,
  sellerSku,
  cjSku,
  quantity,
  targetQuantity,
  price: "32.99",
  minPrice: null,
  state: "LIVE",
});

beforeEach(() => {
  listings.length = 0;
  vi.clearAllMocks();
});

describe("unlinked Amazon listings", () => {
  it("sets quantity 0 for listings with no CJ SKU, even before the first check", async () => {
    listings.push(live("LC-OX-0124", null, 7, null), live("LC-CJZS2593773", "CJZS2593773", 5, 5));
    const file = await amazon.priceQuantityFile("US");
    const rows = file.split("\n").slice(1, -1);
    expect(rows).toEqual(["LC-OX-0124\t\t\t\t0\t\t"]);
  });

  it("leaves Printful listings alone", async () => {
    listings.push(live("PF6b0220f55d64bV18", null, 20, null));
    const file = await amazon.priceQuantityFile("US");
    expect(file.trim().split("\n")).toHaveLength(1);
  });

  it("does not import Printful listings, and clears a fake CJ SKU guessed from a hand-made SKU", async () => {
    listings.push(live("LC-CJ-O121", "CJ-O121", 20, null));
    const report =
      "item-name\tlisting-id\tseller-sku\tprice\tquantity\tasin1\tstatus\n" +
      "Shirt\tX1\tPF6b0220f55d64bV18\t24.99\t20\tB0HSKPX1W9\tActive\n" +
      "Hooks\tX2\tLC-CJ-O121\t29.99\t20\tB0HSR4SF5Q\tActive\n";
    const r = await amazon.importListings("US", report);
    expect(r.imported).toBe(1);
    expect(db.amazonListing.create).not.toHaveBeenCalled();
    const call = db.amazonListing.update.mock.calls[0][0] as { data: { cjSku?: unknown } };
    expect(call.data.cjSku).toBeNull();
  });

  it("links listings in bulk and refuses things that aren't CJ SKUs", async () => {
    listings.push(live("LC-OX-0124", null, 7, null));
    const r = await amazon.linkSkus(
      "US",
      "LC-OX-0124\tCJNSWTZP00105-Black-L\nLC-IS-04\tCJHD1234567\nLC-NT-01\tOX-12\n",
    );
    expect(r.linked).toBe(1);
    expect(r.skipped).toEqual([
      { sellerSku: "LC-IS-04", reason: "LISTING_NOT_FOUND" },
      { sellerSku: "LC-NT-01", reason: "NOT_A_CJ_SKU" },
    ]);
  });

  it("won't approve a new listing without a CJ SKU", async () => {
    listings.push({ ...live("LC-X", null, 0, null), state: "PROPOSED" });
    await expect(amazon.setProposalState("LC-X", "APPROVED")).rejects.toThrow("CJ_SKU_MISSING");
  });
});
