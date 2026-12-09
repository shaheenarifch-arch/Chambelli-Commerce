import { describe, it, expect, vi } from "vitest";

vi.mock("@chambelli/database", () => ({
  db: {},
  Prisma: {},
  AmazonListingState: {},
  AmazonOrderStatus: {},
}));

const {
  SpApiClient,
  spapiConfigFromEnv,
  itemsFromApi,
  orderFromApi,
  statusFromApi,
  SPAPI_SANDBOX_NA,
} = await import("../packages/amazon/src/spapi.ts");

const env = {
  SPAPI_LWA_CLIENT_ID: "id",
  SPAPI_LWA_CLIENT_SECRET: "secret",
  SPAPI_REFRESH_TOKEN: "refresh",
  SPAPI_SELLER_ID: "SELLER1",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function fakeFetch(handler: (url: string, init: RequestInit) => Response) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith("https://api.amazon.com/auth/o2/token"))
      return json(200, { access_token: "atk", expires_in: 3600 });
    return handler(u, init ?? {});
  }) as unknown as typeof fetch;
}

describe("spapiConfigFromEnv", () => {
  it("is null until all three keys are set", () => {
    expect(spapiConfigFromEnv({ SPAPI_LWA_CLIENT_ID: "x" })).toBeNull();
  });
  it("defaults to the sandbox", () => {
    const c = spapiConfigFromEnv(env)!;
    expect(c.endpoint).toBe(SPAPI_SANDBOX_NA);
    expect(c.sandbox).toBe(true);
  });
  it("accepts the live endpoint and rejects others", () => {
    expect(
      spapiConfigFromEnv({ ...env, SPAPI_ENDPOINT: "https://sellingpartnerapi-na.amazon.com/" })!
        .sandbox,
    ).toBe(false);
    expect(() =>
      spapiConfigFromEnv({ ...env, SPAPI_ENDPOINT: "https://evil.example.com" }),
    ).toThrow("SPAPI_ENDPOINT_INVALID");
  });
});

describe("SpApiClient", () => {
  it("gets one LWA token and reuses it", async () => {
    const f = fakeFetch(() =>
      json(200, {
        payload: [
          {
            marketplace: { id: "ATVPDKIKX0DER", countryCode: "US", name: "Amazon.com" },
            participation: { isParticipating: true },
          },
        ],
      }),
    );
    const c = new SpApiClient(spapiConfigFromEnv(env)!, f, 0);
    const m = await c.marketplaceParticipations();
    await c.marketplaceParticipations();
    expect(m[0]).toMatchObject({ countryCode: "US", participating: true });
    const calls = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls;
    expect(calls.filter(([u]) => u.includes("/auth/o2/token"))).toHaveLength(1);
    const api = calls.find(([u]) => u.includes("/sellers/v1/"))!;
    expect((api[1].headers as Record<string, string>)["x-amz-access-token"]).toBe("atk");
  });

  it("retries after 429 and reports Amazon errors", async () => {
    let n = 0;
    const f = fakeFetch(() =>
      n++ === 0
        ? json(429, {})
        : json(403, { errors: [{ code: "Unauthorized", message: "no role" }] }),
    );
    const c = new SpApiClient(spapiConfigFromEnv(env)!, f, 0);
    await expect(c.marketplaceParticipations()).rejects.toThrow("SPAPI_403_Unauthorized");
    expect(n).toBe(2);
  });

  it("follows NextToken pages for orders", async () => {
    const urls: string[] = [];
    const f = fakeFetch((u) => {
      urls.push(u);
      return u.includes("NextToken")
        ? json(200, { payload: { Orders: [{ AmazonOrderId: "B" }] } })
        : json(200, { payload: { Orders: [{ AmazonOrderId: "A" }], NextToken: "t2" } });
    });
    const c = new SpApiClient(spapiConfigFromEnv(env)!, f, 0);
    const o = await c.getOrders({
      marketplaceIds: ["ATVPDKIKX0DER"],
      createdAfter: "2026-12-01T00:00:00Z",
    });
    expect(o.map((x) => x.AmazonOrderId)).toEqual(["A", "B"]);
    expect(urls[0]).toContain("CreatedAfter=2026-12-01");
    expect(urls[1]).not.toContain("CreatedAfter");
  });

  it("patches only price and quantity on the listing", async () => {
    let sent: { url: string; body: unknown } | null = null;
    const f = fakeFetch((u, init) => {
      sent = { url: u, body: JSON.parse(String(init.body)) };
      return json(200, { status: "ACCEPTED", submissionId: "s1" });
    });
    const c = new SpApiClient(spapiConfigFromEnv(env)!, f, 0);
    await c.patchPriceQuantity({
      sellerSku: "LC-CJ1",
      marketplace: "CA",
      productType: "PRODUCT",
      price: 43.081,
      currency: "CAD",
      quantity: 4,
    });
    expect(sent!.url).toContain("/listings/2021-08-01/items/SELLER1/LC-CJ1");
    expect(sent!.url).toContain("marketplaceIds=A2EUQ1WTGCTBG2");
    const body = sent!.body as { patches: Array<{ path: string; value: any[] }> };
    expect(body.patches.map((p) => p.path)).toEqual([
      "/attributes/fulfillment_availability",
      "/attributes/purchasable_offer",
    ]);
    expect(body.patches[1].value[0].our_price[0].schedule[0].value_with_tax).toBe(43.08);
    expect(body.patches[1].value[0].currency).toBe("CAD");
  });

  it("refuses listing changes without the seller ID", async () => {
    const c = new SpApiClient(
      spapiConfigFromEnv({ ...env, SPAPI_SELLER_ID: "" })!,
      fakeFetch(() => json(200, {})),
      0,
    );
    await expect(
      c.patchPriceQuantity({
        sellerSku: "x",
        marketplace: "US",
        productType: "PRODUCT",
        quantity: 1,
      }),
    ).rejects.toThrow("SPAPI_SELLER_ID_NOT_SET");
  });
});

describe("order mapping", () => {
  it("maps statuses", () => {
    expect(statusFromApi("Canceled")).toBe("CANCELLED");
    expect(statusFromApi("Unshipped")).toBe("NEW");
    expect(statusFromApi("Pending")).toBeNull();
  });
  it("keeps only units still to ship", () => {
    const items = itemsFromApi([
      { SellerSKU: "LC-CJJT2535896", Title: "Wall art", QuantityOrdered: 2, QuantityShipped: 1 },
      { SellerSKU: "LC-X", QuantityOrdered: 1, QuantityShipped: 1 },
    ]);
    expect(items).toEqual([
      { sellerSku: "LC-CJJT2535896", cjSku: "CJJT2535896", title: "Wall art", quantity: 1 },
    ]);
  });
  it("leaves restricted address fields empty", () => {
    const o = orderFromApi(
      {
        AmazonOrderId: "702-1",
        PurchaseDate: "2026-12-07T16:07:00Z",
        ShippingAddress: {
          City: "Keswick",
          StateOrRegion: "ON",
          PostalCode: "L4P",
          CountryCode: "CA",
        },
      },
      [],
      "CA",
    );
    expect(o).toMatchObject({
      recipientName: "",
      addressLine1: "",
      city: "Keswick",
      country: "CA",
    });
  });
});

describe("AmazonService SP-API sync", () => {
  it("adds new unshipped orders and cancels unsent ones only", async () => {
    vi.resetModules();
    const store: Record<string, { id: string; status: string }> = {
      "702-OLD": { id: "o1", status: "NEW" },
      "702-SENT": { id: "o2", status: "SENT_TO_CJ" },
    };
    const db = {
      amazonOrder: {
        findUnique: vi.fn(async ({ where }: any) => store[where.amazonOrderId] ?? null),
        update: vi.fn(async () => ({})),
        create: vi.fn(async () => ({})),
      },
    };
    vi.doMock("@chambelli/database", () => ({
      db,
      Prisma: {},
      AmazonListingState: { LIVE: "LIVE" },
      AmazonOrderStatus: {
        NEW: "NEW",
        CJ_FAILED: "CJ_FAILED",
        CANCELLED: "CANCELLED",
        SENT_TO_CJ: "SENT_TO_CJ",
      },
    }));
    const { AmazonService } = await import("../packages/amazon/src/index.ts");
    const api = {
      getOrders: vi.fn(async () => [
        { AmazonOrderId: "702-NEW", OrderStatus: "Unshipped" },
        { AmazonOrderId: "702-OLD", OrderStatus: "Canceled" },
        { AmazonOrderId: "702-SENT", OrderStatus: "Canceled" },
        { AmazonOrderId: "702-PEND", OrderStatus: "Pending" },
      ]),
      getOrderItems: vi.fn(async () => [{ SellerSKU: "LC-CJJT2535896", QuantityOrdered: 1 }]),
    };
    const r = await new AmazonService(0).syncOrdersFromApi(api as any, "CA", 7);
    expect(r).toEqual({ read: 4, created: 1, cancelled: 1 });
    expect(db.amazonOrder.update).toHaveBeenCalledWith({
      where: { id: "o1" },
      data: { status: "CANCELLED" },
    });
    expect((api.getOrders.mock.calls[0] as any)[0].marketplaceIds).toEqual(["A2EUQ1WTGCTBG2"]);
  });
});
