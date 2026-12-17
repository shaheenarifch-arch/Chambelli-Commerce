import { describe, it, expect } from "vitest";
import {
  US_FEE_FIXED,
  US_FEE_PERCENT,
  US_LAUNCH_ENDS,
  US_MIN_PROFIT,
  usMarginPercent,
  usPrice,
} from "../packages/pricing/src/us.js";
import { OPTION_MARKETS } from "../packages/pricing/src/options.js";
import { salePrices } from "../packages/pricing/src/sale.js";

const IN_LAUNCH = new Date("2026-12-10T12:00:00Z");
const AFTER = new Date("2027-04-01T12:00:00Z");

describe("US launch offer: 5% share until Mar 8, 2027, then 30%", () => {
  it("ends at 11:59 pm on Mar 8, 2027 in Boston", () => {
    expect(usMarginPercent(new Date("2027-03-09T04:58:59Z"))).toBe(5);
    expect(usMarginPercent(US_LAUNCH_ENDS)).toBe(30);
    expect(usMarginPercent(new Date("2027-03-08T23:00:00-05:00"))).toBe(5);
  });

  it("$10 cost + $5 shipping: $16.99 during the offer (covers fees), $21.99 after", () => {
    expect(usPrice(10, 5, IN_LAUNCH)).toBe(16.99);
    expect(usPrice(10, 5, AFTER)).toBe(21.99);
  });

  it("never sells below cost + shipping", () => {
    for (const cost of [0.5, 3, 7.25, 19.4, 63])
      expect(usPrice(cost, 5, IN_LAUNCH)).toBeGreaterThan((cost + 5) / 0.95 - 0.005);
  });

  it("keeps the minimum profit after the payment fee, at any cost", () => {
    for (let cost = 0.25; cost <= 400; cost += 0.35)
      for (const ship of [0, 4.2, 12])
        for (const now of [IN_LAUNCH, AFTER]) {
          const price = usPrice(cost, ship, now);
          const left = price * (1 - US_FEE_PERCENT / 100) - US_FEE_FIXED - cost - ship;
          expect(left).toBeGreaterThanOrEqual(US_MIN_PROFIT - 1e-6);
        }
  });

  it("the US option price follows the offer; UK does not", () => {
    const env = {
      SITE_US_SHIPPING_COST: "5",
      UK_SHIPPING_ESTIMATE_GBP: "4",
      USD_TO_GBP_RATE: "0.8",
    };
    const us = OPTION_MARKETS.find((m) => m.code === "US")!;
    expect(us.price(10, env)!.price).toBe(usPrice(10, 5));
    const uk = OPTION_MARKETS.find((m) => m.code === "UK")!;
    // UK keeps its 30% share: £8 cost + £4 delivery = £12 / 0.7 = £17.15 -> £17.99
    expect(uk.price(10, env)!.price).toBe(17.99);
  });

  it("a 15% sale is not lower than the 5% offer price, so the offer price wins", () => {
    expect(salePrices(10, 5, 15, usMarginPercent(IN_LAUNCH))).toBeNull();
  });
});
