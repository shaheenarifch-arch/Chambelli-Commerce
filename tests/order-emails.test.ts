import { describe, it, expect, vi, beforeEach } from "vitest";

// A tiny in-memory stand-in for the order tables the email code touches.
type Row = Record<string, any>;
const store: { orders: Row[]; fulfillments: Row[] } = { orders: [], fulfillments: [] };
let fid = 0;
const withRelations = (o: Row) => ({
  ...o,
  fulfillments: store.fulfillments.filter((f) => f.orderId === o.id),
});
const matches = (o: Row, where: Row) =>
  Object.entries(where).every(([k, v]) => {
    if (k === "status" && v && typeof v === "object" && "in" in v) return v.in.includes(o.status);
    if (k === "status" && v && typeof v === "object" && "notIn" in v)
      return !v.notIn.includes(o.status);
    if (k === "createdAt" || k === "items") return true;
    return o[k] === v;
  });

const db = {
  order: {
    findUnique: vi.fn(async ({ where }) => {
      const o = store.orders.find((x) => x.id === where.id);
      return o ? withRelations(o) : null;
    }),
    findMany: vi.fn(async ({ where }) =>
      store.orders.filter((o) => matches(o, where)).map(withRelations),
    ),
    updateMany: vi.fn(async ({ where, data }) => {
      const hit = store.orders.filter((o) => matches(o, where));
      hit.forEach((o) => Object.assign(o, data));
      return { count: hit.length };
    }),
    update: vi.fn(async ({ where, data }) => {
      const o = store.orders.find((x) => x.id === where.id)!;
      return Object.assign(o, data);
    }),
  },
  website: {
    findUnique: vi.fn(async () => ({ name: "ShopDress", domain: "https://shopdress.us" })),
  },
  fulfillment: {
    update: vi.fn(async ({ where, data }) =>
      Object.assign(
        store.fulfillments.find((f) => f.id === where.id)!,
        data,
      ),
    ),
    create: vi.fn(async ({ data }) => {
      const f = {
        id: `f${++fid}`,
        trackingNumber: null,
        carrier: null,
        trackingUrl: null,
        supplierOrderId: null,
        ...data,
      };
      store.fulfillments.push(f);
      return f;
    }),
  },
};
vi.mock("@chambelli/database", () => ({
  db,
  FulfillmentProvider: { CJ: "CJ", INTERNAL: "INTERNAL" },
  SupplierType: { CJ: "CJ", OWNED: "OWNED" },
  OrderStatus: {
    PENDING_PAYMENT: "PENDING_PAYMENT",
    PAID: "PAID",
    VALIDATION_REQUIRED: "VALIDATION_REQUIRED",
    READY_FOR_FULFILLMENT: "READY_FOR_FULFILLMENT",
    SUBMITTED_TO_SUPPLIER: "SUBMITTED_TO_SUPPLIER",
    PROCESSING: "PROCESSING",
    SHIPPED: "SHIPPED",
    DELIVERED: "DELIVERED",
    CANCELLATION_REQUESTED: "CANCELLATION_REQUESTED",
    CANCELED: "CANCELED",
  },
}));

const n = await import("../packages/notifications/src/index.js");
const { parseOrderDetail } = await import("../packages/cj/src/index.js");

const config = {
  apiKey: "xkeysib-test",
  fromEmail: "agents@getservices.ai",
  fromName: "Chambelli",
  replyTo: "agents@getservices.ai",
};

function newOrder(over: Row = {}): Row {
  const o = {
    id: `o${store.orders.length + 1}`,
    orderNumber: `CH-20261206-0000000${store.orders.length + 1}`,
    websiteId: "w1",
    status: "PAID",
    currency: "USD",
    subtotal: 30,
    discountTotal: 0,
    shippingTotal: 0,
    taxTotal: 0,
    total: 30,
    confirmationEmailAt: null,
    shippedEmailAt: null,
    deliveredEmailAt: null,
    customer: { email: "buyer@example.com", name: "Ayesha Khan" },
    shippingAddress: {
      name: "Ayesha Khan",
      line1: "1 Main St",
      line2: null,
      city: "Boston",
      region: "MA",
      postalCode: "02108",
      country: "US",
    },
    items: [{ title: "Red <Dress> - M", quantity: 2, unitPrice: 15, supplierType: "CJ" }],
    ...over,
  };
  store.orders.push(o);
  return o;
}

let sent: Array<Record<string, any>> = [];
const okFetch = vi.fn(async (_url: string, init: { body: string }) => {
  sent.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ messageId: "m1" }), { status: 201 });
}) as unknown as typeof fetch;

beforeEach(() => {
  store.orders = [];
  store.fulfillments = [];
  sent = [];
  vi.clearAllMocks();
  vi.stubGlobal("fetch", okFetch);
  process.env.BREVO_API_KEY = "xkeysib-test";
  process.env.MAIL_FROM_EMAIL = "agents@getservices.ai";
});

describe("email templates", () => {
  const data = n.sampleOrderData("agents@getservices.ai");

  it("renders all three emails with the order number and help address", () => {
    for (const kind of ["confirmation", "shipped", "delivered"] as const) {
      const e = n.renderEmail(kind, data);
      expect(e.subject).toContain(data.orderNumber);
      expect(e.html).toContain("agents@getservices.ai");
      expect(e.text).toContain(data.orderNumber);
      expect(e.html.toLowerCase()).not.toMatch(/yellow|#ff0|#ffff00|#fc0|#ffd700/);
    }
    expect(n.renderEmail("confirmation", data).html).toContain("$39.99");
  });

  it("puts a tracking link in the shipped email", () => {
    const e = n.renderEmail("shipped", data);
    expect(e.html).toContain("https://t.17track.net/en#nums=9400111899223197428490");
    expect(e.text).toContain("USPS tracking number: 9400111899223197428490");
  });

  it("prefers the carrier link from CJ and ignores non-web links", () => {
    expect(n.trackingLink("X1", "https://carrier.example/t/X1")).toBe(
      "https://carrier.example/t/X1",
    );
    expect(n.trackingLink("X1", "javascript:alert(1)")).toContain("17track");
    expect(n.trackingLink(null, null)).toBeNull();
  });

  it("escapes product names and customer names", () => {
    const e = n.renderEmail("confirmation", {
      ...data,
      customerName: "<script>x</script>",
      items: [{ title: 'Top "A" <b>', quantity: 1, unitPrice: 5 }],
    });
    expect(e.html).not.toContain("<script>");
    expect(e.html).toContain("Top &quot;A&quot; &lt;b&gt;");
  });
});

describe("CJ order detail", () => {
  it("reads status and tracking", () => {
    expect(
      parseOrderDetail({
        orderId: "CJ123",
        orderStatus: "shipped",
        trackNumber: "TRK9",
        logisticName: "USPS",
        trackingUrl: "https://t.example/TRK9",
      }),
    ).toEqual({
      orderId: "CJ123",
      orderStatus: "SHIPPED",
      trackNumber: "TRK9",
      logisticName: "USPS",
      trackingUrl: "https://t.example/TRK9",
    });
    expect(parseOrderDetail(null)).toBeNull();
    expect(parseOrderDetail({})).toBeNull();
  });
});

describe("notifyOrder", () => {
  it("sends nothing and marks nothing when Brevo isn't set up", async () => {
    const o = newOrder();
    const r = await n.notifyOrder(o.id, "confirmation", { config: { ...config, apiKey: "" } });
    expect(r.status).toBe("not_configured");
    expect(sent).toHaveLength(0);
    expect(o.confirmationEmailAt).toBeNull();
  });

  it("sends the confirmation once, from the store's name to the customer", async () => {
    const o = newOrder();
    expect((await n.notifyOrder(o.id, "confirmation", { config })).status).toBe("sent");
    expect((await n.notifyOrder(o.id, "confirmation", { config })).status).toBe("already_sent");
    expect(sent).toHaveLength(1);
    expect(sent[0].sender).toEqual({ email: "agents@getservices.ai", name: "ShopDress" });
    expect(sent[0].to).toEqual([{ email: "buyer@example.com", name: "Ayesha Khan" }]);
    expect(sent[0].replyTo).toEqual({ email: "agents@getservices.ai" });
    expect(sent[0].htmlContent).toContain("shopdress.us");
    expect(o.confirmationEmailAt).toBeInstanceOf(Date);
  });

  it("frees the claim when Brevo refuses, so the next run retries", async () => {
    const o = newOrder();
    const bad = vi.fn(
      async () => new Response(JSON.stringify({ message: "Key not found" }), { status: 401 }),
    ) as unknown as typeof fetch;
    const r = await n.notifyOrder(o.id, "confirmation", { config, fetchImpl: bad });
    expect(r).toMatchObject({ status: "failed" });
    expect(o.confirmationEmailAt).toBeNull();
  });

  it("resends when forced", async () => {
    const o = newOrder();
    await n.notifyOrder(o.id, "confirmation", { config });
    expect((await n.notifyOrder(o.id, "confirmation", { config, force: true })).status).toBe(
      "sent",
    );
    expect(sent).toHaveLength(2);
  });
});

describe("applyShipment", () => {
  it("marks shipped with tracking and emails once, then delivered", async () => {
    const o = newOrder({ status: "SUBMITTED_TO_SUPPLIER" });
    const r1 = await n.applyShipment(o.id, {
      state: "shipped",
      trackingNumber: "TRK1",
      carrier: "USPS",
    });
    expect(r1.email?.status).toBe("sent");
    expect(o.status).toBe("SHIPPED");
    expect(store.fulfillments[0]).toMatchObject({
      provider: "CJ",
      trackingNumber: "TRK1",
      status: "SHIPPED",
    });
    expect(sent[0].subject).toContain("shipped");
    expect(sent[0].htmlContent).toContain("TRK1");

    const r2 = await n.applyShipment(o.id, { state: "delivered" });
    expect(r2.email?.status).toBe("sent");
    expect(o.status).toBe("DELIVERED");
    expect(sent[1].subject).toContain("Delivered");

    // A late "shipped" after delivery sends nothing.
    const r3 = await n.applyShipment(o.id, { state: "shipped", trackingNumber: "TRK1" });
    expect(r3.email).toBeNull();
    expect(sent).toHaveLength(2);
  });

  it("refuses unpaid or cancelled orders", async () => {
    const o = newOrder({ status: "PENDING_PAYMENT" });
    await expect(n.applyShipment(o.id, { state: "shipped", trackingNumber: "T" })).rejects.toThrow(
      "ORDER_NOT_SHIPPABLE",
    );
  });
});

describe("checkShipments", () => {
  const cjWith = (map: Record<string, any>) =>
    ({ orderDetail: vi.fn(async (id: string) => map[id] ?? null) }) as any;

  it("finds an order by our order number and emails shipped, then delivered", async () => {
    const o = newOrder();
    const cj = cjWith({
      [o.orderNumber]: {
        orderId: "CJ900",
        orderStatus: "SHIPPED",
        trackNumber: "TRK9",
        logisticName: "USPS",
        trackingUrl: null,
      },
    });
    const s = await n.checkShipments(cj, { delayMs: 0 });
    expect(s).toMatchObject({ checked: 1, foundInCj: 1, shipped: 1, emailsSent: 1 });
    expect(store.fulfillments[0]).toMatchObject({
      supplierOrderId: "CJ900",
      trackingNumber: "TRK9",
    });

    // Next run: nothing new while still in transit.
    const again = await n.checkShipments(cj, { delayMs: 0 });
    expect(again.emailsSent).toBe(0);

    cj.orderDetail.mockImplementation(async (id: string) =>
      id === "CJ900"
        ? {
            orderId: "CJ900",
            orderStatus: "DELIVERED",
            trackNumber: "TRK9",
            logisticName: "USPS",
            trackingUrl: null,
          }
        : null,
    );
    const last = await n.checkShipments(cj, { delayMs: 0 });
    expect(last).toMatchObject({ delivered: 1, emailsSent: 1 });
    expect(o.status).toBe("DELIVERED");
    expect(sent.map((x) => x.subject)).toEqual([
      `Your order has shipped: ${o.orderNumber}`,
      `Delivered: your order ${o.orderNumber}`,
    ]);
  });

  it("waits for a tracking number and leaves CJ-cancelled orders for a person", async () => {
    const a = newOrder();
    const b = newOrder();
    store.fulfillments.push({
      id: "fx",
      orderId: b.id,
      provider: "CJ",
      status: "SUBMITTED",
      supplierOrderId: "CJB",
      trackingNumber: null,
      carrier: null,
      trackingUrl: null,
    });
    const cj = cjWith({
      [a.orderNumber]: {
        orderId: "CJA",
        orderStatus: "SHIPPED",
        trackNumber: null,
        logisticName: null,
        trackingUrl: null,
      },
      CJB: {
        orderId: "CJB",
        orderStatus: "CANCELLED",
        trackNumber: null,
        logisticName: null,
        trackingUrl: null,
      },
    });
    const s = await n.checkShipments(cj, { delayMs: 0 });
    expect(s.shipped).toBe(0);
    expect(s.cancelledInCj).toEqual([b.orderNumber]);
    expect(a.status).toBe("SUBMITTED_TO_SUPPLIER");
    expect(b.status).toBe("PAID");
    expect(sent).toHaveLength(0);
  });

  it("skips orders CJ doesn't know", async () => {
    newOrder();
    const s = await n.checkShipments(cjWith({}), { delayMs: 0 });
    expect(s).toMatchObject({ checked: 1, foundInCj: 0, errors: 0 });
  });
});

describe("sendMissedConfirmations", () => {
  it("sends confirmations that didn't go out, skipping unpaid orders", async () => {
    newOrder();
    newOrder({ status: "PENDING_PAYMENT" });
    newOrder({ confirmationEmailAt: new Date() });
    expect(await n.sendMissedConfirmations()).toBe(1);
    expect(sent).toHaveLength(1);
  });
});
