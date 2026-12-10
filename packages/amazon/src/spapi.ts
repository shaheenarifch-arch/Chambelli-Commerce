/**
 * Amazon Selling Partner API (SP-API) client for Love$Care on Amazon US, Canada and Mexico.
 *
 * - Login with Amazon (LWA): swaps the refresh token for a 1-hour access token, cached.
 * - Orders: reads orders and their items (Orders API v0).
 * - Listings: updates price and quantity of a live listing (Listings Items API 2021-08-01).
 *
 * Sandbox first: with SPAPI_ENDPOINT set to the sandbox host, Amazon answers with fixed sample
 * data and nothing touches the real store. Help: docs/SP-API.md
 * Amazon docs: https://developer-docs.amazon.com/sp-api/docs/
 */
import { cjSkuFromSellerSku, type Marketplace } from "./rules.js";
import type { OrderItem } from "./orders.js";

export const LWA_TOKEN_URL = "https://api.amazon.com/auth/o2/token";
export const SPAPI_PRODUCTION_NA = "https://sellingpartnerapi-na.amazon.com";
export const SPAPI_SANDBOX_NA = "https://sandbox.sellingpartnerapi-na.amazon.com";

/** Amazon's marketplace IDs for the three North America stores Chambelli controls. */
export const MARKETPLACE_IDS: Record<Marketplace, string> = {
  US: "ATVPDKIKX0DER",
  CA: "A2EUQ1WTGCTBG2",
  MX: "A1AM78C64UM0Y8",
};

export interface SpApiConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  endpoint: string;
  /** Merchant token (Seller Central > Settings > Account Info > Merchant Token). Needed for listings. */
  sellerId: string | null;
  sandbox: boolean;
}

/** Reads SPAPI_* settings. Returns null until the client ID, secret and refresh token are all set. */
export function spapiConfigFromEnv(env: Record<string, string | undefined>): SpApiConfig | null {
  const v = (k: string) => env[k]?.trim() || null;
  const clientId = v("SPAPI_LWA_CLIENT_ID");
  const clientSecret = v("SPAPI_LWA_CLIENT_SECRET");
  const refreshToken = v("SPAPI_REFRESH_TOKEN");
  if (!clientId || !clientSecret || !refreshToken) return null;
  const endpoint = (v("SPAPI_ENDPOINT") ?? SPAPI_SANDBOX_NA).replace(/\/+$/, "");
  if (!/^https:\/\/(sandbox\.)?sellingpartnerapi-(na|eu|fe)\.amazon\.com$/.test(endpoint))
    throw new Error("SPAPI_ENDPOINT_INVALID");
  return {
    clientId,
    clientSecret,
    refreshToken,
    endpoint,
    sellerId: v("SPAPI_SELLER_ID"),
    sandbox: endpoint.includes("://sandbox."),
  };
}

export class SpApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(`SPAPI_${status}_${code}: ${message}`.slice(0, 500));
  }
}

type Fetch = typeof fetch;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ApiOrder {
  AmazonOrderId: string;
  PurchaseDate?: string;
  OrderStatus?: string;
  MarketplaceId?: string;
  ShippingAddress?: {
    Name?: string;
    AddressLine1?: string;
    AddressLine2?: string;
    City?: string;
    StateOrRegion?: string;
    PostalCode?: string;
    CountryCode?: string;
    Phone?: string;
  };
}

export interface ApiOrderItem {
  SellerSKU?: string;
  Title?: string;
  QuantityOrdered?: number;
  QuantityShipped?: number;
}

export class SpApiClient {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private cfg: SpApiConfig,
    private fetchFn: Fetch = fetch,
    private retryDelayMs = 2000,
  ) {}

  get sandbox() {
    return this.cfg.sandbox;
  }

  /** LWA access token, refreshed a minute before it runs out. */
  async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt - 60_000 > Date.now()) return this.token.value;
    const res = await this.fetchFn(LWA_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: this.cfg.refreshToken,
        client_id: this.cfg.clientId,
        client_secret: this.cfg.clientSecret,
      }).toString(),
    });
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !body.access_token)
      throw new SpApiError(res.status, body.error ?? "LWA_FAILED", body.error_description ?? "");
    this.token = {
      value: body.access_token,
      expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
    };
    return this.token.value;
  }

  /** One SP-API call. Retries up to 3 times when Amazon says slow down (429) or has a 5xx. */
  async request<T>(
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    opts: { query?: Record<string, string | string[] | undefined>; body?: unknown } = {},
  ): Promise<T> {
    const url = new URL(this.cfg.endpoint + path);
    for (const [k, val] of Object.entries(opts.query ?? {})) {
      if (val === undefined) continue;
      url.searchParams.set(k, Array.isArray(val) ? val.join(",") : val);
    }
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchFn(url.toString(), {
        method,
        headers: {
          "x-amz-access-token": await this.accessToken(),
          "content-type": "application/json",
          accept: "application/json",
          "user-agent": "Chambelli/0.2 (Language=TypeScript)",
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await sleep(this.retryDelayMs * 2 ** attempt);
        continue;
      }
      const text = await res.text();
      const json = text ? JSON.parse(text) : {};
      if (!res.ok) {
        const err = json?.errors?.[0] ?? {};
        throw new SpApiError(res.status, err.code ?? "ERROR", err.message ?? text.slice(0, 200));
      }
      return json as T;
    }
  }

  /** Which stores this account sells in. A cheap call that proves the keys work. */
  async marketplaceParticipations() {
    const r = await this.request<{
      payload?: Array<{
        marketplace: { id: string; countryCode: string; name: string };
        participation: { isParticipating: boolean };
      }>;
    }>("GET", "/sellers/v1/marketplaceParticipations");
    return (r.payload ?? []).map((p) => ({
      marketplaceId: p.marketplace.id,
      countryCode: p.marketplace.countryCode,
      name: p.marketplace.name,
      participating: p.participation.isParticipating,
    }));
  }

  /** Orders created after a date, every page. */
  async getOrders(input: {
    marketplaceIds: string[];
    createdAfter: string;
    statuses?: string[];
    maxPages?: number;
  }): Promise<ApiOrder[]> {
    const out: ApiOrder[] = [];
    let next: string | undefined;
    const maxPages = input.maxPages ?? 10;
    for (let page = 0; page < maxPages; page++) {
      const r = await this.request<{ payload?: { Orders?: ApiOrder[]; NextToken?: string } }>(
        "GET",
        "/orders/v0/orders",
        {
          query: next
            ? { MarketplaceIds: input.marketplaceIds, NextToken: next }
            : {
                MarketplaceIds: input.marketplaceIds,
                CreatedAfter: input.createdAfter,
                OrderStatuses: input.statuses,
              },
        },
      );
      out.push(...(r.payload?.Orders ?? []));
      next = r.payload?.NextToken;
      if (!next) break;
    }
    return out;
  }

  async getOrderItems(orderId: string): Promise<ApiOrderItem[]> {
    const out: ApiOrderItem[] = [];
    let next: string | undefined;
    for (let page = 0; page < 10; page++) {
      const r = await this.request<{
        payload?: { OrderItems?: ApiOrderItem[]; NextToken?: string };
      }>("GET", `/orders/v0/orders/${encodeURIComponent(orderId)}/orderItems`, {
        query: next ? { NextToken: next } : undefined,
      });
      out.push(...(r.payload?.OrderItems ?? []));
      next = r.payload?.NextToken;
      if (!next) break;
    }
    return out;
  }

  /**
   * Sets price and/or quantity of one live listing (seller-fulfilled). Nothing else on the
   * listing changes. Needs SPAPI_SELLER_ID.
   */
  async patchPriceQuantity(input: {
    sellerSku: string;
    marketplace: Marketplace;
    productType: string;
    price?: number | null;
    currency?: string;
    quantity?: number | null;
  }) {
    if (!this.cfg.sellerId) throw new Error("SPAPI_SELLER_ID_NOT_SET");
    const marketplaceId = MARKETPLACE_IDS[input.marketplace];
    const patches: unknown[] = [];
    if (input.quantity !== null && input.quantity !== undefined)
      patches.push({
        op: "replace",
        path: "/attributes/fulfillment_availability",
        value: [{ fulfillment_channel_code: "DEFAULT", quantity: Math.max(0, input.quantity) }],
      });
    if (input.price !== null && input.price !== undefined)
      patches.push({
        op: "replace",
        path: "/attributes/purchasable_offer",
        value: [
          {
            marketplace_id: marketplaceId,
            currency: input.currency ?? "USD",
            our_price: [{ schedule: [{ value_with_tax: Number(input.price.toFixed(2)) }] }],
          },
        ],
      });
    if (!patches.length) return null;
    return this.request<{ status: string; submissionId: string; issues?: unknown[] }>(
      "PATCH",
      `/listings/2021-08-01/items/${encodeURIComponent(this.cfg.sellerId)}/${encodeURIComponent(input.sellerSku)}`,
      {
        query: { marketplaceIds: marketplaceId },
        body: { productType: input.productType, patches },
      },
    );
  }
}

/** Amazon order status → Chambelli's, for orders Chambelli has not sent to CJ yet. */
export function statusFromApi(s: string | undefined): "NEW" | "SHIPPED" | "CANCELLED" | null {
  if (s === "Canceled") return "CANCELLED";
  if (s === "Shipped") return "SHIPPED";
  if (s === "Unshipped" || s === "PartiallyShipped") return "NEW";
  return null; // Pending (not paid yet) and others: leave alone
}

/** Order items from the API in Chambelli's shape (CJ SKU guessed from the LC- seller SKU). */
export function itemsFromApi(items: ApiOrderItem[]): OrderItem[] {
  return items
    .filter((i) => i.SellerSKU && (i.QuantityOrdered ?? 0) > (i.QuantityShipped ?? 0))
    .map((i) => ({
      sellerSku: i.SellerSKU!,
      cjSku: cjSkuFromSellerSku(i.SellerSKU!),
      title: i.Title ?? i.SellerSKU!,
      quantity: (i.QuantityOrdered ?? 0) - (i.QuantityShipped ?? 0),
    }));
}

/**
 * The order fields Chambelli keeps. Without Amazon's restricted-data role the buyer's name,
 * street and phone come back empty: those still come from the Unshipped Orders report upload,
 * and CJ ordering waits (ADDRESS_INCOMPLETE) until they are there.
 */
export function orderFromApi(o: ApiOrder, items: OrderItem[], marketplace: Marketplace) {
  const a = o.ShippingAddress ?? {};
  return {
    amazonOrderId: o.AmazonOrderId,
    marketplace,
    purchaseDate: o.PurchaseDate ? new Date(o.PurchaseDate) : null,
    recipientName: a.Name ?? "",
    addressLine1: a.AddressLine1 ?? "",
    addressLine2: a.AddressLine2 ?? null,
    city: a.City ?? "",
    region: a.StateOrRegion ?? "",
    postalCode: a.PostalCode ?? "",
    country: (a.CountryCode ?? marketplace).toUpperCase(),
    phone: a.Phone ?? null,
    items,
  };
}
