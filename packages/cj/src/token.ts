/**
 * Keeps a valid CJ access token without anyone pasting a new one into the server.
 *
 * With CJ_API_KEY set (CJ → My CJ → Authorization → API), the token is fetched from CJ, saved in
 * the CjToken table (shared by the API and the worker), and renewed with the refresh token a day
 * before it expires. If the refresh token has also expired, a new pair is fetched from the API key.
 * Without CJ_API_KEY, the fixed CJ_ACCESS_TOKEN is used as before.
 *
 * CJ help: https://developers.cjdropshipping.com/en/api/api2/api/auth.html
 */

/** Renew this long before the access token runs out. */
const RENEW_BEFORE_MS = 24 * 60 * 60 * 1000;

export interface CJTokenOptions {
  baseUrl: string;
  apiKey?: string;
  /** Fixed token from CJ_ACCESS_TOKEN; used when there is no API key, or as a last resort. */
  fallbackToken?: string;
}

interface Stored {
  accessToken: string;
  accessTokenExpiresAt: Date;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

/** The store the token lives in; the CjToken table in production, swappable in tests. */
export interface CJTokenStore {
  load(): Promise<Stored | null>;
  save(t: Stored): Promise<void>;
}

/** The part of the Prisma client the token store needs (the CjToken table). */
interface CjTokenTable {
  cjToken: {
    findUnique(args: { where: { id: string } }): Promise<Stored | null>;
    upsert(args: {
      where: { id: string };
      create: Stored & { id: string };
      update: Stored;
    }): Promise<unknown>;
  };
}

/** Keeps the token in the CjToken table, so the API and the worker share one token. */
export function dbTokenStore(db: CjTokenTable): CJTokenStore {
  return {
    load: () => db.cjToken.findUnique({ where: { id: "cj" } }),
    save: async (t) => {
      await db.cjToken.upsert({ where: { id: "cj" }, create: { id: "cj", ...t }, update: t });
    },
  };
}

/** True when CJ can be reached: either an API key or a fixed token is set. */
export function cjConfigured(o: CJTokenOptions): boolean {
  return Boolean(o.baseUrl && (o.apiKey || o.fallbackToken));
}

async function authCall(baseUrl: string, path: string, body: object): Promise<Stored> {
  const r = await fetch(`${baseUrl}/authentication/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await r.json().catch(() => ({}))) as {
    result?: boolean;
    message?: string;
    data?: {
      accessToken?: string;
      accessTokenExpiryDate?: string;
      refreshToken?: string;
      refreshTokenExpiryDate?: string;
    };
  };
  const d = json.data;
  if (!r.ok || json.result === false || !d?.accessToken || !d.refreshToken)
    throw new Error(`CJ_AUTH_FAILED (${path}): ${json.message ?? `HTTP ${r.status}`}`);
  const date = (s: string | undefined, fallbackDays: number) => {
    const t = s ? new Date(s) : null;
    return t && !Number.isNaN(t.getTime()) ? t : new Date(Date.now() + fallbackDays * 86_400_000);
  };
  return {
    accessToken: d.accessToken,
    accessTokenExpiresAt: date(d.accessTokenExpiryDate, 15),
    refreshToken: d.refreshToken,
    refreshTokenExpiresAt: date(d.refreshTokenExpiryDate, 180),
  };
}

/**
 * Returns a function that gives a valid CJ access token, renewing it when needed.
 * Pass it to `new CJConnector(...)` in place of a fixed token.
 */
export function cjTokenProvider(o: CJTokenOptions, store: CJTokenStore): () => Promise<string> {
  let cached: Stored | null = null;
  let pending: Promise<string> | null = null;

  const fresh = (t: Stored | null) =>
    t && t.accessTokenExpiresAt.getTime() - Date.now() > RENEW_BEFORE_MS ? t : null;

  async function resolve(): Promise<string> {
    if (!o.apiKey) {
      if (!o.fallbackToken) throw new Error("CJ_NOT_CONFIGURED");
      return o.fallbackToken;
    }
    const ok = fresh(cached);
    if (ok) return ok.accessToken;
    const saved = await store.load().catch(() => null);
    if (fresh(saved)) {
      cached = saved;
      return saved!.accessToken;
    }
    let next: Stored | null = null;
    if (saved && saved.refreshTokenExpiresAt.getTime() > Date.now()) {
      next = await authCall(o.baseUrl, "refreshAccessToken", {
        refreshToken: saved.refreshToken,
      }).catch((e) => {
        console.warn("CJ token refresh failed, getting a new one from the API key:", e.message);
        return null;
      });
    }
    try {
      next ??= await authCall(o.baseUrl, "getAccessToken", { apiKey: o.apiKey });
    } catch (e) {
      // Keep working on whatever token is still valid rather than failing outright.
      if (saved && saved.accessTokenExpiresAt.getTime() > Date.now()) return saved.accessToken;
      if (o.fallbackToken) return o.fallbackToken;
      throw e;
    }
    await store.save(next);
    cached = next;
    console.log(`CJ access token renewed; valid until ${next.accessTokenExpiresAt.toISOString()}`);
    return next.accessToken;
  }

  return () => {
    // One renewal at a time: CJ allows one auth call per second.
    pending ??= resolve().finally(() => (pending = null));
    return pending;
  };
}
