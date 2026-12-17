import { computePrice, ending99 } from "./math.js";

/**
 * US share (shopdress.us and chambelli.com/us, USD prices from CJ's US warehouse).
 *
 * Launch offer (Shaheen, Dec 8, 2026: "for the next three months I would claim only 5 per cent
 * profit"): US prices keep a 5% share instead of 30% until 11:59 pm on Mar 8, 2027 (Boston time),
 * then go back to 30% by themselves. UK, Europe, Canada, the other chapters and Amazon (Love and
 * Care) are not touched. Help: docs/US-LAUNCH-PRICES.md
 */
export const US_REGULAR_MARGIN_PERCENT = 30;
export const US_LAUNCH_MARGIN_PERCENT = 5;
/** End of the 5% offer: Mar 8, 2027 11:59 pm in Boston (EST, UTC-5). */
export const US_LAUNCH_ENDS = new Date("2027-03-09T04:59:00Z");

/** The US share in force at `now`: 5% during the launch offer, 30% after it. */
export function usMarginPercent(now: Date = new Date()): number {
  return now < US_LAUNCH_ENDS ? US_LAUNCH_MARGIN_PERCENT : US_REGULAR_MARGIN_PERCENT;
}

/**
 * Payment fees a US price must cover (Dec 17, 2026), using the dearer provider so the price holds
 * however the shopper pays. PayPal checkout: 3.49% + $0.49; Stripe cards: 2.9% + $0.30.
 * Fees: https://www.paypal.com/us/webapps/mpp/merchant-fees and https://stripe.com/pricing
 */
export const US_FEE_PERCENT = 3.49;
export const US_FEE_FIXED = 0.49;
/** Least profit (USD) kept on a US item after CJ cost, shipping and the payment fee. */
export const US_MIN_PROFIT = 0.5;

/** Lowest US price that pays CJ cost, shipping and the payment fee and still keeps US_MIN_PROFIT. */
export function usFloorPrice(cost: number, shipping: number): number {
  return (cost + shipping + US_FEE_FIXED + US_MIN_PROFIT) / (1 - US_FEE_PERCENT / 100);
}

/** US site price for one option: CJ cost + US shipping at the share in force, never below the
 * price that covers payment fees (usFloorPrice), ending .99. */
export function usPrice(cost: number, shipping: number, now: Date = new Date()): number {
  const share = computePrice(cost, shipping, 0, usMarginPercent(now));
  return ending99(Math.max(share, usFloorPrice(cost, shipping)));
}
