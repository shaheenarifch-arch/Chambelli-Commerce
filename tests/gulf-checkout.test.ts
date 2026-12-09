import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";

process.env.ADMIN_API_KEY = "test-admin-key-0123456789abcdef";
process.env.REDIS_URL = "";
process.env.STRIPE_SECRET_KEY = "sk_test_placeholder";
process.env.PUBLIC_API_BASE_URL = "https://api.example.com/";

/** Saudi Arabia / UAE checkout (Zambeel, docs/SA-AE.md): cash on delivery, mobile required. */
const aeSite = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "ae-home",
  active: true,
  market: "AE",
  currency: "AED",
};
const order = {
  id: "33333333-3333-4333-8333-333333333333",
  orderNumber: "CH-TEST1",
  status: "PENDING_PAYMENT",
  total: 59,
  currency: "AED",
};
const db = {
  website: { findUnique: vi.fn(async () => aeSite), findMany: vi.fn(async () => []) },
  customer: { upsert: vi.fn(async () => ({ id: "cust-1" })) },
  address: {
    create: vi.fn(async (a: { data: unknown }) => ({ id: "addr-1", ...(a.data as object) })),
  },
  payment: { upsert: vi.fn(async () => ({})) },
};
vi.mock("@chambelli/database", () => ({
  db,
  EventType: {},
  PaymentProvider: { STRIPE: "STRIPE", PAYPAL: "PAYPAL", COD: "COD" },
  PaymentStatus: {},
  OrderStatus: { PENDING_PAYMENT: "PENDING_PAYMENT" },
  CartStatus: {},
  ProductStatus: {},
  PromotionType: {},
  Prisma: {},
}));
const confirmCashOnDelivery = vi.fn(async () => ({ status: "PAID", orderId: order.id }));
const createFromCart = vi.fn(async () => order);
vi.mock("@chambelli/orders", () => ({
  OrderService: class {
    createFromCart = createFromCart;
    confirmCashOnDelivery = confirmCashOnDelivery;
    finalizePayment = vi.fn();
  },
}));
vi.mock("@chambelli/cart", () => ({
  CartService: class {
    summary = vi.fn(async () => ({ subtotal: 59, lines: [{}] }));
  },
}));
const notifyOrder = vi.fn(async () => ({ status: "sent" }));
vi.mock("@chambelli/notifications", async (orig) => ({
  ...(await orig<object>()),
  notifyOrder,
}));

const { buildApp } = await import("../apps/api/src/app.js");
let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp({ logger: false });
});
afterAll(() => app.close());
beforeEach(() => vi.clearAllMocks());

const checkout = (
  address: Record<string, string | undefined>,
  paymentProvider: "COD" | "STRIPE" | "PAYPAL" = "COD",
) =>
  app.inject({
    method: "POST",
    url: "/v1/checkout",
    payload: {
      cartId: "22222222-2222-4222-8222-222222222222",
      websiteId: aeSite.id,
      customerEmail: "shopper@example.com",
      address: { name: "Test Shopper", line1: "Villa 3, Al Wasl Rd", city: "Dubai", ...address },
      paymentProvider,
      idempotencyKey: "idem-key-123456",
    },
  });

describe("Chambelli UAE checkout (Zambeel)", () => {
  it("only delivers inside the UAE", async () => {
    const res = await checkout({ country: "SA", phone: "0501234567" });
    expect(res.json().error).toBe("SHIPPING_COUNTRY_NOT_SUPPORTED");
  });

  it("needs a UAE mobile number (the courier calls to confirm)", async () => {
    expect((await checkout({ country: "AE" })).json().error).toBe("INVALID_PHONE");
    expect((await checkout({ country: "AE", phone: "04 123 4567" })).json().error).toBe(
      "INVALID_PHONE",
    );
  });

  it("refuses PayPal, and cards until GULF_CARD_PAYMENTS=true", async () => {
    // PayPal isn't set up in this test, so it stops even earlier (503); either way no order.
    const paypal = await checkout({ country: "AE", phone: "0501234567" }, "PAYPAL");
    expect(paypal.statusCode).toBeGreaterThanOrEqual(400);
    const card = await checkout({ country: "AE", phone: "0501234567" }, "STRIPE");
    expect(card.statusCode).toBe(400);
    expect(card.json().error).toBe("PAYMENT_METHOD_NOT_AVAILABLE");
    expect(createFromCart).not.toHaveBeenCalled();
  });

  it("places a cash-on-delivery order without a postcode", async () => {
    const res = await checkout({ country: "AE", phone: "+971 50 123 4567" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      orderId: order.id,
      orderNumber: "CH-TEST1",
      total: 59,
      currency: "AED",
      cashOnDelivery: true,
    });
    // Saved with the number Zambeel's file needs, and an open COD payment.
    expect(db.address.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ phone: "971501234567", postalCode: "" }),
      }),
    );
    expect(db.payment.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ provider: "COD", status: "PENDING" }),
      }),
    );
    expect(confirmCashOnDelivery).toHaveBeenCalledWith(order.id);
    expect(notifyOrder).toHaveBeenCalledWith(order.id, "confirmation");
  });

  it("reports a sold-out item instead of placing the order", async () => {
    confirmCashOnDelivery.mockResolvedValueOnce({
      status: "VALIDATION_REQUIRED",
      orderId: order.id,
      reason: "Out of stock",
    } as never);
    const res = await checkout({ country: "AE", phone: "0501234567" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("INVENTORY_CHANGED");
    expect(notifyOrder).not.toHaveBeenCalled();
  });
});

describe("Chambelli Pakistan checkout (Zambeel, docs/PK.md)", () => {
  const pkSite = { ...aeSite, slug: "pk-home", market: "PK", currency: "PKR" };
  const pk = (address: Record<string, string | undefined>, pay: "COD" | "STRIPE" = "COD") => {
    db.website.findUnique.mockResolvedValueOnce(pkSite as never);
    return checkout({ city: "Lahore", region: "Punjab", ...address }, pay);
  };

  it("only delivers inside Pakistan, to a Pakistani mobile", async () => {
    expect((await pk({ country: "AE", phone: "03001234567" })).json().error).toBe(
      "SHIPPING_COUNTRY_NOT_SUPPORTED",
    );
    expect((await pk({ country: "PK", phone: "042 35761234" })).json().error).toBe("INVALID_PHONE");
  });

  it("refuses cards until GULF_CARD_PAYMENTS=true", async () => {
    const card = await pk({ country: "PK", phone: "03001234567" }, "STRIPE");
    expect(card.json().error).toBe("PAYMENT_METHOD_NOT_AVAILABLE");
    expect(createFromCart).not.toHaveBeenCalled();
  });

  it("places a cash-on-delivery order with the number Zambeel's file needs", async () => {
    const res = await pk({ country: "PK", phone: "0300 1234567" });
    expect(res.statusCode).toBe(200);
    expect(res.json().cashOnDelivery).toBe(true);
    expect(db.address.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ country: "PK", phone: "923001234567", postalCode: "" }),
      }),
    );
    expect(confirmCashOnDelivery).toHaveBeenCalledWith(order.id);
  });
});

describe("cash on delivery elsewhere", () => {
  it("is refused outside the Gulf, and other markets still need a postcode", async () => {
    db.website.findUnique.mockResolvedValueOnce({ ...aeSite, market: "US", currency: "USD" });
    const cod = await checkout({ country: "US", postalCode: "02108" });
    expect(cod.json().error).toBe("PAYMENT_METHOD_NOT_AVAILABLE");
    db.website.findUnique.mockResolvedValueOnce({ ...aeSite, market: "US", currency: "USD" });
    const noZip = await checkout({ country: "US" }, "STRIPE");
    expect(noZip.json().error).toBe("INVALID_POSTAL_CODE");
  });
});
