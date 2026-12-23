import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = {
  syncJob: {
    findMany: vi.fn(async (_args: any) => [] as Array<{ type: string }>),
    create: vi.fn(async (_args: any) => ({ id: "job" })),
    update: vi.fn(async (_args: any) => ({})),
  },
  // Each chapter's sync starts here; stopping it shows which chapters ran.
  supplier: {
    upsert: vi.fn(async (_args: any) => Promise.reject(new Error("stop"))),
  },
};
vi.mock("@chambelli/database", () => ({
  db,
  SupplierType: { ZAMBEEL: "ZAMBEEL" },
  ProductStatus: {},
  Prisma: {},
}));
const { syncZambeel } = await import("../apps/worker/src/zambeel.js");
const started = () => db.supplier.upsert.mock.calls.map(([a]) => a.where.slug);

describe("Zambeel sync at start-up", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const m of ["SA", "AE", "PK"]) vi.stubEnv(`ZAMBEEL_SYNC_${m}`, "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("runs nothing when every chapter finished recently", async () => {
    db.syncJob.findMany.mockResolvedValueOnce(
      ["SA", "AE", "PK"].map((m) => ({ type: `ZAMBEEL_PRODUCTS_${m}` })),
    );
    await syncZambeel({ skipIfWithinHours: 20 });
    expect(started()).toEqual([]);
    const { where } = db.syncJob.findMany.mock.calls[0][0];
    expect(where.status.in).toEqual(["COMPLETED", "COMPLETED_WITH_ERRORS"]);
    const hours = (Date.now() - where.startedAt.gte.getTime()) / 3600_000;
    expect(hours).toBeCloseTo(20, 1);
  });

  it("still runs a chapter that has not finished", async () => {
    db.syncJob.findMany.mockResolvedValueOnce(
      ["SA", "AE"].map((m) => ({ type: `ZAMBEEL_PRODUCTS_${m}` })),
    );
    await syncZambeel({ skipIfWithinHours: 20 }).catch(() => undefined);
    expect(started()).toHaveLength(1);
    expect(started()[0]).toMatch(/pk/i);
  });

  it("the daily run never skips", async () => {
    await syncZambeel().catch(() => undefined);
    expect(db.syncJob.findMany).not.toHaveBeenCalled();
    expect(started()).toHaveLength(1);
  });
});
