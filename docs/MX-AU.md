# Chambelli Mexico and Australia chapters

Sell CJ products held in **Mexican (MX)** and **Australian (AU)** warehouses on
[chambelli.com/mx](https://chambelli.com/mx/) (MXN) and [chambelli.com/au](https://chambelli.com/au/) (AUD),
with local delivery built into every price. Built the same way as the [Germany chapter](DE.md); one row per
country in `packages/pricing/src/chapters.ts`.

Why these two (CJ stock by country, hub dashboard, Dec 8, 2026): Mexico 5,317 and Australia 1,239 products in
stock. Brazil (4), the UAE (3), Saudi Arabia (1), Malaysia (1) and Indonesia (0) have too little, so their
chambelli.com chapters stay "coming soon" ([COUNTRIES.md](COUNTRIES.md)).

## 1. Turn on the syncs

Add these to `/etc/chambelli/env` on the server, then re-run the install command ([DEPLOY.md](DEPLOY.md)):

| Setting                                                 | What it does                                                   | Starting value |
| ------------------------------------------------------- | -------------------------------------------------------------- | -------------- |
| `CJ_SYNC_MX` / `CJ_SYNC_AU`                             | Turns the country's pass on (runs first in the daily sync)       | `true`         |
| `USD_TO_MXN_RATE` / `USD_TO_AUD_RATE`                   | Converts CJ's USD cost. Update it when the rate moves          | `18` / `1.43`  |
| `MX_SHIPPING_ESTIMATE_MXN` / `AU_SHIPPING_ESTIMATE_AUD` | Average CJ delivery cost inside the country, built into prices | `100` / `9`    |
| `MX_MIN_MARGIN_PERCENT` / `AU_MIN_MARGIN_PERCENT`       | Minimum margin before tax                                      | `30`           |
| `MX_TAX_PERCENT` / `AU_TAX_PERCENT`                     | IVA / GST added on top. Keep `0` until you are registered      | `0`            |
| `MX_MIN_PRICE_MXN` / `AU_MIN_PRICE_AUD`                 | Skip items cheaper than this (bulk parts, craft bits)          | `199` / `15`   |

Rates: [USD→MXN](https://wise.com/us/currency-converter/usd-to-mxn-rate),
[USD→AUD](https://wise.com/us/currency-converter/usd-to-aud-rate). Check the delivery estimates against CJ's
shipping calculator for each warehouse ([CJ shipping calculation](https://cjdropshipping.com/service-fee)) and
adjust.

Price = (CJ cost × rate + local delivery) ÷ (1 − margin), then + tax if set. Example (Mexico):
$10 × 18 = MX$180 + MX$100 = MX$280 ÷ 0.70 = **MX$400**, shown as MX$400.99.

Each synced product gets a `<sku>-MX` (MXN) or `<sku>-AU` (AUD) variant and the tag `mx` / `au`. New products
stay **drafts** until you approve them. CJ allows one request per second, so each pass is slow on purpose.

## 2. Department sources

`config/cj-site-map.json` has one source per chambelli.com department for each country (`mx-fashion`,
`mx-pets`, ..., `au-fashion`, `au-pets`, ...), copied from the Europe sources: each searches the country's
warehouse for its own `terms`, keeps titles that match its `titleMatch` words and links up to 50 products.
Products with plugs that don't fit the country are kept out (`titleExclude`: Mexico uses US-style plugs,
Australia its own). `config/departments.json` lists each under its department.

**Approve** each source on the hub's **Carousels** page, one at a time: it prices each product in MXN/AUD,
checks CJ's stock in that country and puts it live. chambelli.com/mx and /au switch from "coming soon" to
products by themselves within about 30 minutes.

## 3. Checkout

Product pages: `/mx/p/{slug}` and `/au/p/{slug}` (served by the hub, shown under chambelli.com). Checkout runs
in Chambelli itself with Stripe or PayPal, charged in **MXN** or **AUD**:

- delivery inside that country only (`MX` or `AU`);
- Mexico: 5-digit código postal (e.g. `06600`) and state; Australia: 4-digit postcode (e.g. `2000`) and state;
- nothing is added at checkout: delivery and any tax are in the price.

Orders are placed in CJ by hand at first (same as the other chapters): choose the **Mexico** or **Australia**
warehouse when you place the CJ order.

## 4. Before selling for real (not tax advice)

- **Australia GST:** overseas sellers of low-value goods (A$1,000 or less) to Australian consumers must
  register for GST once their Australian sales reach A$75,000 a year; goods stocked inside Australia follow the
  normal GST rules. [ATO: GST on low value imported goods](https://www.ato.gov.au/businesses-and-organisations/international-tax-for-business/gst-for-non-resident-businesses/gst-on-low-value-imported-goods).
  When registered, set `AU_TAX_PERCENT=10`.
- **Mexico IVA:** selling to Mexican consumers may require registering with the SAT and charging 16% IVA.
  [SAT](https://www.sat.gob.mx/). When registered, set `MX_TAX_PERCENT=16`.
- **Payments:** Stripe and PayPal both support MXN and AUD; check that your accounts accept them.
