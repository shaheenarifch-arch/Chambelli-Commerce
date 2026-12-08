/**
 * Prices for each CJ colour/size in each Chambelli market, using the exact rule that market
 * already uses for its single "Ships from ..." price. Table-driven, so a new country chapter is
 * one more row in OPTION_MARKETS. Pure (no database), so it is unit tested.
 * Help: docs/VARIANTS.md
 */
import { computePrice, ending99 } from "./math.js";
import { ukPrice } from "./uk.js";
import { dePrice } from "./de.js";
import { canadaPrice } from "./canada.js";
import { CHAPTER_LIST, chapterPrice, chapterSettings } from "./chapters.js";
import { usPrice } from "./us.js";

export interface OptionMarket {
  /** Chambelli market code, also the variant SKU suffix ("-US"). */
  code: string;
  /** CJ warehouse country for this market's stock. */
  country: string;
  currency: string;
  /** Price hold: a sync never changes a live price; the new one waits for your OK. */
  holdPrices: boolean;
  /** Selling price for a CJ cost in USD, or null when the market isn't configured. */
  price(costUsd: number, env: Record<string, string | undefined>): PricedOption | null;
}

export interface PricedOption {
  cost: number;
  shipping: number;
  price: number;
}

const num = (v: string | undefined) => (v === undefined || v === "" ? NaN : Number(v));

export const OPTION_MARKETS: OptionMarket[] = [
  {
    code: "US",
    country: "US",
    currency: "USD",
    holdPrices: false,
    // Same as autopublish/Approve: the US share (5% until Mar 8, 2027, then 30%; us.ts) on CJ
    // cost + SITE_US_SHIPPING_COST, ending .99.
    price(costUsd, env) {
      const ship = num(env.SITE_US_SHIPPING_COST);
      if (!(costUsd > 0) || !(ship >= 0)) return null;
      return { cost: costUsd, shipping: ship, price: usPrice(costUsd, ship) };
    },
  },
  {
    code: "UK",
    country: "GB",
    currency: "GBP",
    holdPrices: true,
    price(costUsd, env) {
      const p = ukPrice(
        costUsd,
        num(env.UK_SHIPPING_ESTIMATE_GBP),
        num(env.USD_TO_GBP_RATE),
        Number(env.UK_MIN_MARGIN_PERCENT ?? 30),
        Number(env.UK_VAT_PERCENT ?? 0),
      );
      return p ? { cost: p.cost, shipping: p.shipping, price: ending99(p.price) } : null;
    },
  },
  {
    code: "DE",
    country: "DE",
    currency: "EUR",
    holdPrices: true,
    price(costUsd, env) {
      const p = dePrice(
        costUsd,
        num(env.DE_SHIPPING_ESTIMATE_EUR),
        num(env.USD_TO_EUR_RATE),
        Number(env.DE_MIN_MARGIN_PERCENT ?? 30),
        Number(env.DE_VAT_PERCENT ?? 0),
      );
      return p ? { cost: p.cost, shipping: p.shipping, price: ending99(p.price) } : null;
    },
  },
  {
    code: "CA",
    country: "CA",
    currency: "CAD",
    holdPrices: false,
    price(costUsd, env) {
      const p = canadaPrice(
        costUsd,
        num(env.CA_SHIPPING_ESTIMATE_CAD),
        num(env.USD_TO_CAD_RATE),
        Number(env.CA_MIN_MARGIN_PERCENT ?? 30),
      );
      return p ? { cost: p.cost, shipping: p.shipping, price: p.price } : null;
    },
  },
  // Mexico (MXN), Australia (AUD), Malaysia (MYR) and Indonesia (IDR) chapters, Dec 2026 (chapters.ts).
  ...CHAPTER_LIST.map((c): OptionMarket => ({
    code: c.market,
    country: c.country,
    currency: c.currency,
    holdPrices: true,
    price(costUsd, env) {
      const s = chapterSettings(c, env);
      const p = s ? chapterPrice(costUsd, s) : null;
      return p ? { cost: p.cost, shipping: p.shipping, price: c.shelfPrice(p.price) } : null;
    },
  })),
];

/** Shopper-facing name of one option: its values joined ("Red / L"). */
export function optionLabel(values: string[]): string {
  return values.filter(Boolean).join(" / ") || "Standard";
}
