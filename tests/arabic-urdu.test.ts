import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";

/**
 * Arabic (Saudi Arabia, UAE) and Urdu (Pakistan) product text, Dec 2026: the worker's translation job
 * (apps/worker/src/translate.ts) and the product API's ?lang= (apps/api/src/routes/public.ts).
 * Help: docs/ARABIC-URDU.md
 */
process.env.ADMIN_API_KEY = "test-admin-key-0123456789abcdef";
process.env.REDIS_URL = "";
process.env.PUBLIC_API_BASE_URL = "https://api.example.com/";
process.env.STRIPE_SECRET_KEY = "";

const saSite = {
  id: "22222222-2222-4222-8222-222222222222",
  slug: "sa-home",
  name: "Chambelli Saudi Arabia · Home",
  domain: "chambelli.com/sa/d/home",
  active: true,
  market: "SA",
  currency: "SAR",
};
const saProduct = {
  id: "p-sa",
  slug: "zb-ceramic-pot-set",
  title: "Ceramic Sugar & Milk Pot Set",
  description: "Two ceramic pots.\nGift box.",
  imageUrl: "https://example.com/pot.jpg",
  category: "Home",
  status: "ACTIVE",
  translations: {
    ar: {
      title: "طقم أواني سكر وحليب سيراميك",
      description: "إناءان من السيراميك.\nعلبة هدية.",
      src: "x",
    },
  },
  variants: [
    { id: "v-sa", name: "White", price: 59, compareAtPrice: null, currency: "SAR", quantity: 3 },
  ],
  assignments: [{ website: saSite }],
};

const job = { id: "job-1" };
const db = {
  product: {
    findUnique: vi.fn(async ({ where }: { where: { slug?: string; id?: string } }) =>
      where.slug === saProduct.slug ? saProduct : where.id ? { translations: null } : null,
    ),
    findMany: vi.fn(async () => [] as unknown[]),
    update: vi.fn(async () => ({})),
  },
  website: { findUnique: vi.fn(async () => saSite), findMany: vi.fn(async () => []) },
  syncJob: {
    create: vi.fn(async () => job),
    update: vi.fn(async () => ({})),
    findMany: vi.fn(async () => [] as Array<{ details: unknown }>),
  },
};
vi.mock("@chambelli/database", () => ({
  db,
  EventType: {},
  PaymentProvider: { STRIPE: "STRIPE", PAYPAL: "PAYPAL" },
  PaymentStatus: {},
  OrderStatus: {},
  CartStatus: {},
  ProductStatus: { ACTIVE: "ACTIVE", DRAFT: "DRAFT" },
  PromotionType: {},
  Prisma: {},
}));

const { buildApp } = await import("../apps/api/src/app.js");
const { translated } = await import("../apps/api/src/translations.js");
const T = await import("../apps/worker/src/translate.js");

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp({ logger: false });
});
afterAll(() => app.close());

describe("product API in Arabic", () => {
  it("returns the Arabic name and description with ?lang=ar, and the English name beside it", async () => {
    const res = await app.inject(`/v1/products/${saProduct.slug}?market=SA&lang=ar`);
    expect(res.statusCode).toBe(200);
    const p = res.json().product;
    expect(p.title).toBe("طقم أواني سكر وحليب سيراميك");
    expect(p.description).toContain("إناءان");
    expect(p.titleEn).toBe("Ceramic Sugar & Milk Pot Set");
    expect(p.lang).toBe("ar");
  });

  it("stays English without ?lang= and for a language the product has no text in", async () => {
    expect(
      (await app.inject(`/v1/products/${saProduct.slug}?market=SA`)).json().product.title,
    ).toBe("Ceramic Sugar & Milk Pot Set");
    const ur = (await app.inject(`/v1/products/${saProduct.slug}?market=SA&lang=ur`)).json()
      .product;
    expect(ur.title).toBe("Ceramic Sugar & Milk Pot Set");
    expect(ur.lang).toBe("en");
  });

  it("rejects an unknown language", async () => {
    expect((await app.inject(`/v1/products/${saProduct.slug}?lang=xx`)).statusCode).toBe(400);
  });

  it("translated() needs a non-empty name", () => {
    expect(translated({ ar: { title: " " } }, "ar")).toBeNull();
    expect(translated(null, "ar")).toBeNull();
    expect(translated({ ar: { title: "اسم" } }, "de")).toBeNull();
  });
});

describe("translation job helpers", () => {
  it("reads Claude's JSON answer and ignores unknown ids and empty names", () => {
    const text =
      'Here: {"items":[{"id":"a","title":" اسم ","description":"وصف"},{"id":"zz","title":"x"},{"id":"b","title":""}]}';
    const got = T.parseAnswer(text, ["a", "b"]);
    expect([...got.keys()]).toEqual(["a"]);
    expect(got.get("a")).toEqual({ title: "اسم", description: "وصف" });
    expect(T.parseAnswer("not json", ["a"]).size).toBe(0);
  });

  it("hashes the English text so a changed name is translated again", () => {
    expect(T.sourceHash("A", "b")).toBe(T.sourceHash("A", "b"));
    expect(T.sourceHash("A", "b")).not.toBe(T.sourceHash("A2", "b"));
  });

  it("cuts long descriptions at a sentence", () => {
    const long = "Sentence one is here. ".repeat(200);
    const d = T.descriptionForPrompt(long);
    expect(d.length).toBeLessThanOrEqual(2500);
    expect(d.endsWith(".")).toBe(true);
  });

  it("is off without ANTHROPIC_API_KEY and uses Haiku 5.5 with a US$0.10 daily cap by default", () => {
    expect(T.translateSettings({})).toBeNull();
    expect(T.translateSettings({ ANTHROPIC_API_KEY: "k" })).toMatchObject({
      model: "claude-haiku-5-5",
      capUsd: 0.1,
      priceIn: 0.1,
      priceOut: 0.5,
    });
  });
});

describe("translation job", () => {
  const products = [
    {
      id: "p1",
      title: "Ceramic Pot",
      description: "Nice pot.",
      translations: null,
      assignments: [{ website: { market: "SA" } }],
    },
    {
      id: "p2",
      title: "Lawn Chair",
      description: null,
      translations: { ur: { title: "کرسی", src: T.sourceHash("Lawn Chair", null) } },
      assignments: [{ website: { market: "PK" } }],
    },
    {
      id: "p3",
      title: "Desk Lamp",
      description: "",
      translations: { ur: { title: "old", src: "stale" } },
      assignments: [{ website: { market: "PK" } }],
    },
  ];
  const answer = (items: Array<{ id: string }>, lang: string) => ({
    ok: true,
    json: async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify({
            items: items.map((i) => ({ id: i.id, title: `${lang}-${i.id}`, description: "" })),
          }),
        },
      ],
      usage: { input_tokens: 1000, output_tokens: 2000 },
    }),
  });
  beforeEach(() => {
    vi.clearAllMocks();
    db.product.findMany.mockResolvedValue(products);
    db.syncJob.findMany.mockResolvedValue([]);
  });

  it("translates only what is missing or changed, in the chapter's language, and logs the cost", async () => {
    const fetcher = vi.fn(async (_url: unknown, init: { body: string }) => {
      const body = JSON.parse(init.body);
      const items = JSON.parse(body.messages[0].content).items;
      return answer(items, body.system.includes("Urdu") ? "ur" : "ar");
    });
    const r = await T.translateProducts(
      { ANTHROPIC_API_KEY: "k" },
      fetcher as unknown as typeof fetch,
    );
    expect(r).toMatchObject({ done: 2, failures: 0, stoppedByCap: false });
    // p1 in Arabic (Saudi Arabia), p3 in Urdu (its English changed); p2 is up to date.
    expect(fetcher).toHaveBeenCalledTimes(2);
    const written = db.product.update.mock.calls.map(
      (c) =>
        (
          c as unknown as [
            { where: { id: string }; data: { translations: Record<string, { title: string }> } },
          ]
        )[0],
    );
    expect(written.map((w) => [w.where.id, Object.keys(w.data.translations)])).toEqual([
      ["p1", ["ar"]],
      ["p3", ["ur"]],
    ]);
    expect(written[1].data.translations.ur.title).toBe("ur-p3");
    // 2 requests x (1000 in x $0.10 + 2000 out x $0.50) per million tokens
    expect((r as { costUsd: number }).costUsd).toBeCloseTo(2 * 0.0011, 6);
    expect(db.syncJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "COMPLETED", processed: 2 }),
      }),
    );
  });

  it("stops at the daily cap, counting what earlier runs spent today", async () => {
    db.syncJob.findMany.mockResolvedValue([{ details: { costUsd: 0.999 } }]);
    const fetcher = vi.fn();
    const r = await T.translateProducts(
      { ANTHROPIC_API_KEY: "k" },
      fetcher as unknown as typeof fetch,
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(r).toMatchObject({ done: 0, stoppedByCap: true, left: 2 });
  });

  it("does nothing without an API key", async () => {
    expect(await T.translateProducts({}, vi.fn() as unknown as typeof fetch)).toEqual({
      skipped: "no ANTHROPIC_API_KEY",
    });
    expect(db.syncJob.create).not.toHaveBeenCalled();
  });
});
