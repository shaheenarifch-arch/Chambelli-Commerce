import { Redis } from "ioredis";
import { db, ProductStatus } from "@chambelli/database";

const MAX_PRODUCTS = 50;
const CACHE_SECONDS = 600;
/**
 * Highest price a carousel shows, in the site's own currency (default 500). CJ lists some
 * products at a placeholder cost near $999, which priced them over $1,400 on the sites.
 * Products above this stay on the hub but never show to shoppers. Help: docs/CJ-SITE-MAP.md
 */
const maxPriceEnv = Number(process.env.CAROUSEL_MAX_PRICE);
export const CAROUSEL_MAX_PRICE = maxPriceEnv > 0 ? maxPriceEnv : 500;

/**
 * The limit above is about USD 500. In currencies with much smaller units it would hide almost
 * everything (PKR 500 is under $2, MXN 500 about $28), so for those it is multiplied by roughly
 * how many units make a dollar (Dec 2026). Override one with CAROUSEL_MAX_PRICE_<CURRENCY>,
 * e.g. CAROUSEL_MAX_PRICE_PKR=150000. Every other currency keeps CAROUSEL_MAX_PRICE as it is.
 * Help: docs/CJ-SITE-MAP.md ("Price limit")
 */
const SMALL_UNIT_CURRENCIES: Record<string, number> = {
  PKR: 280,
  MXN: 18,
  IDR: 16000,
  BRL: 5.5,
};
export function carouselMaxPrice(currency: string): number {
  const own = Number(process.env[`CAROUSEL_MAX_PRICE_${currency.toUpperCase()}`]);
  if (own > 0) return own;
  return CAROUSEL_MAX_PRICE * (SMALL_UNIT_CURRENCIES[currency.toUpperCase()] ?? 1);
}

const redis = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 })
  : null;
redis?.on("error", () => {
  // Cache is optional: errors are handled per call and the feed falls back to the database.
});

async function cacheGet(key: string): Promise<string | null> {
  if (!redis) return null;
  try {
    return await redis.get(key);
  } catch {
    return null;
  }
}

async function cacheSet(key: string, value: string) {
  if (!redis) return;
  try {
    await redis.set(key, value, "EX", CACHE_SECONDS);
  } catch {
    // ignore: a cache miss next time is harmless
  }
}

export interface FeedProduct {
  id: string;
  variantId: string;
  slug: string;
  title: string;
  imageUrl: string | null;
  category: string;
  price: number;
  compareAtPrice: number | null;
  currency: string;
  position: number;
}

export interface Feed {
  site: { id: string; slug: string; market: string };
  placement: string;
  products: FeedProduct[];
}

export class FeedService {
  async get(
    siteSlug: string,
    placement = "article-footer",
    limit = MAX_PRODUCTS,
  ): Promise<Feed | null> {
    const take = Math.max(1, Math.min(limit, MAX_PRODUCTS));
    const key = `feed:${siteSlug}:${placement}:${take}`;
    const cached = await cacheGet(key);
    if (cached) return JSON.parse(cached) as Feed;

    const site = await db.website.findUnique({ where: { slug: siteSlug } });
    if (!site || !site.active) return null;
    const now = new Date();
    const rows = await db.productAssignment.findMany({
      where: {
        websiteId: site.id,
        placement,
        active: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        ],
        product: {
          status: ProductStatus.ACTIVE,
          // Only variants priced in the site's currency (CAD on the Canada site, USD on US sites).
          variants: {
            some: {
              active: true,
              quantity: { gt: 0 },
              currency: site.currency,
              price: { lte: carouselMaxPrice(site.currency) },
            },
          },
        },
      },
      include: {
        product: {
          include: {
            variants: {
              where: {
                active: true,
                quantity: { gt: 0 },
                currency: site.currency,
                price: { lte: carouselMaxPrice(site.currency) },
              },
              orderBy: { price: "asc" },
              take: 1,
            },
          },
        },
      },
      // Manual priority first, then the learned performance score.
      orderBy: [{ priority: "desc" }, { product: { score: { finalScore: "desc" } } }],
      take,
    });
    const products: FeedProduct[] = rows.flatMap((r) => {
      const v = r.product.variants[0];
      if (!v) return [];
      return [
        {
          id: r.product.id,
          variantId: v.id,
          slug: r.product.slug,
          title: r.product.title,
          imageUrl: r.product.imageUrl,
          category: r.product.category,
          price: Number(v.price),
          compareAtPrice: v.compareAtPrice ? Number(v.compareAtPrice) : null,
          currency: v.currency ?? site.currency,
          position: 0,
        },
      ];
    });
    products.forEach((p, i) => (p.position = i + 1));
    const out: Feed = {
      site: { id: site.id, slug: site.slug, market: site.market },
      placement,
      products,
    };
    await cacheSet(key, JSON.stringify(out));
    return out;
  }

  /** Drop cached feeds for a site. Uses SCAN, which does not block Redis like KEYS does. */
  async invalidate(siteSlug: string) {
    if (!redis) return;
    try {
      let cursor = "0";
      do {
        const [next, keys] = await redis.scan(cursor, "MATCH", `feed:${siteSlug}:*`, "COUNT", 100);
        cursor = next;
        if (keys.length) await redis.del(...keys);
      } while (cursor !== "0");
    } catch {
      // cache entries expire on their own
    }
  }
}
