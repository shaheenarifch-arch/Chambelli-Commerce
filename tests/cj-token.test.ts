import { describe, it, expect, vi, afterEach } from "vitest";
import { cjTokenProvider, type CJTokenStore } from "../packages/cj/src/token.js";
import { CJConnector } from "../packages/cj/src/index.js";

const DAY = 86_400_000;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

function memoryStore(initial: Awaited<ReturnType<CJTokenStore["load"]>> = null) {
  let row = initial;
  return {
    load: vi.fn(async () => row),
    save: vi.fn(async (t) => {
      row = t;
    }),
    get row() {
      return row;
    },
  };
}

function cjAuth(accessToken: string, refreshToken = "ref-new") {
  return new Response(
    JSON.stringify({
      result: true,
      data: {
        accessToken,
        accessTokenExpiryDate: iso(15 * DAY),
        refreshToken,
        refreshTokenExpiryDate: iso(180 * DAY),
      },
    }),
    { status: 200 },
  );
}

afterEach(() => vi.restoreAllMocks());

describe("cjTokenProvider", () => {
  it("uses the fixed token when no API key is set", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const get = cjTokenProvider(
      { baseUrl: "https://cj.test", fallbackToken: "fixed" },
      memoryStore(),
    );
    expect(await get()).toBe("fixed");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("gets a token from the API key and saves it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(cjAuth("acc-1"));
    const store = memoryStore();
    const get = cjTokenProvider({ baseUrl: "https://cj.test", apiKey: "KEY" }, store);
    expect(await get()).toBe("acc-1");
    expect(fetchSpy.mock.calls[0]![0]).toBe("https://cj.test/authentication/getAccessToken");
    expect(JSON.parse(String(fetchSpy.mock.calls[0]![1]!.body))).toEqual({ apiKey: "KEY" });
    expect(store.row?.accessToken).toBe("acc-1");
    // Cached: no second CJ call.
    expect(await get()).toBe("acc-1");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("reuses a saved token that is still fresh", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const store = memoryStore({
      accessToken: "saved",
      accessTokenExpiresAt: new Date(Date.now() + 5 * DAY),
      refreshToken: "r",
      refreshTokenExpiresAt: new Date(Date.now() + 100 * DAY),
    });
    const get = cjTokenProvider({ baseUrl: "https://cj.test", apiKey: "KEY" }, store);
    expect(await get()).toBe("saved");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("renews with the refresh token when the access token is about to expire", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(cjAuth("acc-2"));
    const store = memoryStore({
      accessToken: "old",
      accessTokenExpiresAt: new Date(Date.now() + 2 * 3_600_000),
      refreshToken: "ref-old",
      refreshTokenExpiresAt: new Date(Date.now() + 100 * DAY),
    });
    const get = cjTokenProvider({ baseUrl: "https://cj.test", apiKey: "KEY" }, store);
    expect(await get()).toBe("acc-2");
    expect(fetchSpy.mock.calls[0]![0]).toBe("https://cj.test/authentication/refreshAccessToken");
    expect(JSON.parse(String(fetchSpy.mock.calls[0]![1]!.body))).toEqual({
      refreshToken: "ref-old",
    });
  });

  it("falls back to the API key when the refresh is refused", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: false, message: "bad" })))
      .mockResolvedValueOnce(cjAuth("acc-3"));
    const store = memoryStore({
      accessToken: "old",
      accessTokenExpiresAt: new Date(Date.now() - DAY),
      refreshToken: "ref-old",
      refreshTokenExpiresAt: new Date(Date.now() + 100 * DAY),
    });
    const get = cjTokenProvider({ baseUrl: "https://cj.test", apiKey: "KEY" }, store);
    expect(await get()).toBe("acc-3");
    expect(fetchSpy.mock.calls[1]![0]).toBe("https://cj.test/authentication/getAccessToken");
  });

  it("keeps using the fixed token if CJ auth is down", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 500 }));
    const get = cjTokenProvider(
      { baseUrl: "https://cj.test", apiKey: "KEY", fallbackToken: "fixed" },
      memoryStore(),
    );
    expect(await get()).toBe("fixed");
  });

  it("makes only one CJ auth call for parallel requests", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(cjAuth("acc-4"));
    const get = cjTokenProvider({ baseUrl: "https://cj.test", apiKey: "KEY" }, memoryStore());
    const [a, b] = await Promise.all([get(), get()]);
    expect([a, b]).toEqual(["acc-4", "acc-4"]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("CJConnector sends the renewed token", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ result: true, data: { list: [] } })));
    await new CJConnector(async () => "live-token", "https://cj.test").listProducts(1, 10);
    const headers = fetchSpy.mock.calls[0]![1]!.headers as Record<string, string>;
    expect(headers["CJ-Access-Token"]).toBe("live-token");
  });
});
