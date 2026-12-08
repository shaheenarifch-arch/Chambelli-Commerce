import { describe, it, expect, vi, beforeEach } from "vitest";
import { CJConnector } from "../packages/cj/src/index.js";

/** CJ warehouse survey: in-stock products per country, for new Chambelli chapters (Dec 2026). */
const jobs: Array<Record<string, any>> = [];
const db = {
  syncJob: {
    create: vi.fn(async ({ data }: any) => {
      const j = { id: `j${jobs.length}`, startedAt: new Date(), ...data };
      jobs.push(j);
      return j;
    }),
    update: vi.fn(async ({ where, data }: any) =>
      Object.assign(
        jobs.find((j) => j.id === where.id)!,
        data,
      ),
    ),
    findFirst: vi.fn(
      async () => jobs.filter((j) => j.status?.startsWith("COMPLETED")).at(-1) ?? null,
    ),
  },
};
vi.mock("@chambelli/database", () => ({ db }));
const { surveyWarehouses, surveyDue, SURVEY_COUNTRIES } =
  await import("../apps/worker/src/survey.js");

beforeEach(() => {
  jobs.length = 0;
  vi.clearAllMocks();
});

describe("surveyWarehouses", () => {
  it("counts every country, most stock first, and marks existing chapters", async () => {
    const stock: Record<string, number> = { CN: 90000, US: 5200, DE: 800, AU: 300, TH: 40 };
    const cj = {
      countProducts: vi.fn(async (code: string) => {
        if (code === "BR") throw new Error("CJ_HTTP_500");
        return stock[code] ?? 0;
      }),
    } as any;
    const rows = await surveyWarehouses(cj, async () => {});
    expect(cj.countProducts).toHaveBeenCalledTimes(Object.keys(SURVEY_COUNTRIES).length);
    expect(rows.slice(0, 5).map((r) => [r.code, r.products])).toEqual([
      ["CN", 90000],
      ["US", 5200],
      ["DE", 800],
      ["AU", 300],
      ["TH", 40],
    ]);
    expect(rows.find((r) => r.code === "US")!.chapter).toBe("chambelli.com/us");
    expect(rows.find((r) => r.code === "AU")!.chapter).toBe("chambelli.com/au");
    expect(rows.find((r) => r.code === "TH")!.chapter).toBeNull();
    expect(rows.at(-1)).toMatchObject({ code: "BR", products: null }); // failed answers last
    expect(jobs[0]).toMatchObject({
      type: "CJ_WAREHOUSE_SURVEY",
      status: "COMPLETED_WITH_ERRORS",
      failures: 1,
    });
  });

  it("runs at most once a week", async () => {
    expect(await surveyDue()).toBe(true);
    await surveyWarehouses({ countProducts: async () => 1 } as any, async () => {});
    expect(await surveyDue()).toBe(false);
    expect(await surveyDue(Date.now() + 8 * 24 * 3600 * 1000)).toBe(true);
  });
});

describe("CJConnector.countProducts", () => {
  it("reads CJ's total for the filtered list", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ result: true, data: { total: 1234, list: [] } })),
      );
    vi.stubGlobal("fetch", fetch);
    expect(await new CJConnector("tok", "https://cj.test").countProducts("au")).toBe(1234);
    expect(String(fetch.mock.calls[0][0])).toContain("countryCode=AU");
    expect(String(fetch.mock.calls[0][0])).toContain("startInventory=1");
    vi.unstubAllGlobals();
  });
});
