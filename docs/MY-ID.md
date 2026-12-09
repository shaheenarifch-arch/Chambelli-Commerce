# Chambelli Malaysia and Indonesia chapters

Sell CJ products on [chambelli.com/my](https://chambelli.com/my/) (MYR) and
[chambelli.com/id](https://chambelli.com/id/) (IDR). CJ holds almost no stock inside either country (survey of
Dec 8, 2026: Malaysia 1, Indonesia 0), so both chapters sell from **CJ's China warehouse** (about 1.58 million
products in stock), with delivery from China built into every price. Delivery is shown as **7 to 15 business
days**. Built like the Mexico and Australia chapters ([MX-AU.md](MX-AU.md)); one row each in
`packages/pricing/src/chapters.ts` (`country: "CN"`, `shipTo: "MY"` / `"ID"`).

Local supplier options for later are in the "Chambelli suppliers by market" Sheet (Kumoten, Kime, Gatti in
Malaysia; Evermos and Tokopedia sellers in Indonesia), none of which connects automatically today.

## 1. Turn on the syncs

Add these to `/etc/chambelli/env` on the server, then re-run the install command ([DEPLOY.md](DEPLOY.md)):

| Setting                                                 | What it does                                                         | Starting value  |
| ------------------------------------------------------- | -------------------------------------------------------------------- | --------------- |
| `CJ_SYNC_MY` / `CJ_SYNC_ID`                             | Turns the pass on (runs right after the Mexico and Australia passes) | `true`          |
| `USD_TO_MYR_RATE` / `USD_TO_IDR_RATE`                   | Converts CJ's USD cost. Update it when the rate moves                | `4.1` / `18200` |
| `MY_SHIPPING_ESTIMATE_MYR` / `ID_SHIPPING_ESTIMATE_IDR` | Average CJ delivery cost from China to the shopper, in prices        | `25` / `90000`  |
| `MY_MIN_MARGIN_PERCENT` / `ID_MIN_MARGIN_PERCENT`       | Minimum margin before tax                                            | `30`            |
| `MY_TAX_PERCENT` / `ID_TAX_PERCENT`                     | Tax added on top. Keep `0` until you are registered                  | `0`             |
| `MY_MIN_PRICE_MYR` / `ID_MIN_PRICE_IDR`                 | Skip items cheaper than this                                         | `29` / `99000`  |

Rates: [USD→MYR](https://wise.com/us/currency-converter/usd-to-myr-rate),
[USD→IDR](https://wise.com/us/currency-converter/usd-to-idr-rate). Check the delivery estimates against CJ's
shipping calculator from China to each country ([CJ shipping calculation](https://cjdropshipping.com/service-fee)).

Only the department searches run for these chapters (the general China list is too large): each `my-…` and
`id-…` source in `config/cj-site-map.json` searches CJ's China warehouse for its `terms` and keeps titles that
match its `titleMatch` words. Plugs that don't fit are kept out (Malaysia uses UK-style plugs, Indonesia EU-style).
Set `CJ_SYNC_MY_MAX_PAGES` / `CJ_SYNC_ID_MAX_PAGES` to also take pages of the general list.

Prices: Malaysia ends in .99 (RM 49.99); Indonesia is rounded up to a whole Rp 1,000 ending in 900 (Rp 154.900).

## 2. Approve

On the hub's **Carousels** page, approve each "Chambelli Malaysia: …" and "Chambelli Indonesia: …" source, one
at a time. chambelli.com/my and /id switch from "coming soon" to products by themselves within about 30 minutes.

## 3. Checkout

Product pages: `/my/p/{slug}` and `/id/p/{slug}`. **Card only (Stripe)**: PayPal takes MYR only from accounts in
Malaysia and does not offer IDR ([PayPal currencies](https://developer.paypal.com/docs/reports/reference/paypal-supported-currencies/)),
so the product page hides PayPal and the API refuses it (`PAYPAL_NOT_AVAILABLE`). Delivery inside that country
only, 5-digit postcode. Check that your Stripe account accepts MYR and IDR
([Stripe currencies](https://docs.stripe.com/currencies)). Many shoppers there prefer e-wallets and bank transfer,
which Stripe does not cover here.

Orders are placed in CJ by hand at first: choose the **China** warehouse and a tracked line to Malaysia/Indonesia.

## 4. Before selling for real (not tax advice)

- **Malaysia:** low-value goods sold online to Malaysian consumers can carry 10% sales tax collected by the seller
  once sales pass the registration threshold. [Royal Malaysian Customs (MySST)](https://mysst.customs.gov.my/).
- **Indonesia:** imported parcels pay import duty and VAT on arrival, which the shopper may be charged. Check
  CJ's delivered-duty options before selling.
