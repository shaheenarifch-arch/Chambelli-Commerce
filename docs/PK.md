# Chambelli Pakistan chapter (Zambeel)

Sell on [chambelli.com/pk](https://chambelli.com/pk/) in Pakistani rupees (PKR) with products from
[Zambeel](https://www.myzambeel.com), the same dropshipper as Saudi Arabia and the UAE. CJ has no stock in Pakistan,
while Zambeel's Pakistan catalog has about 250 in-stock products (Dec 8, 2026), shipped from Zambeel's Pakistan
warehouse and Pakistani vendors, with **cash on delivery** in **2 to 4 days**.

It works exactly like the Gulf chapters, so read [SA-AE.md](SA-AE.md) for the full flow (sync → approve → order file).
Only the differences are listed here.

|                       | Saudi Arabia / UAE | Pakistan                                                                                     |
| --------------------- | ------------------ | -------------------------------------------------------------------------------------------- |
| Currency              | SAR / AED          | **PKR**                                                                                      |
| Zambeel delivery      | SAR 26 / AED 20    | **PKR 220 per parcel, charged on delivered AND returned parcels**                            |
| Zambeel COD tax       | 0%                 | **4%** of what the courier collects, taken from your payout                                  |
| Delivery time         | 1-3 days           | **2-4 days**                                                                                 |
| Mobile number         | 05x xxx xxxx       | **03xx xxxxxxx** (saved as 923xxxxxxxxx for Zambeel's file)                                  |
| Address               | Emirate / district | **Province** required, postal code optional                                                  |
| Product page language | English            | English, with a short **Urdu** line on delivery, cash on delivery and the order confirmation |

## 1. Zambeel (once, you)

1. In [portal.myzambeel.com](https://portal.myzambeel.com) → **Stores Integration**, the Manual store
   **chambelli.com PK** is registered (done Dec 8, 2026).
2. Payouts go to the account already set under **Bank Accounts** (weekly).

## 2. Turn on the Pakistan sync

Add to `/etc/chambelli/env` on the server, then re-run the install command ([DEPLOY.md](DEPLOY.md)):

| Setting                    | What it does                                                                                            | Default |
| -------------------------- | ------------------------------------------------------------------------------------------------------- | ------- |
| `ZAMBEEL_SYNC_PK`          | Turns the daily Pakistan sync on (05:15 UTC, and at worker start if none finished in the last 20 hours) | off     |
| `PK_SHIPPING_ESTIMATE_PKR` | Zambeel's delivery cost per parcel, built into every price                                              | `220`   |
| `PK_MIN_MARGIN_PERCENT`    | Minimum margin. A refused or returned parcel still costs PKR 220, so keep it high                       | `40`    |
| `PK_COD_FEE_PERCENT`       | Zambeel's cash-on-delivery tax, built into every price                                                  | `4`     |
| `PK_TAX_PERCENT`           | Sales tax added on top. Keep `0` unless you register for it                                             | `0`     |
| `PK_MIN_PRICE_PKR`         | Skip items cheaper than this                                                                            | `499`   |
| `ZAMBEEL_GOLD`             | Also take products only Zambeel **Gold** members may sell. Leave off on the free plan                   | off     |

`GULF_CASH_ON_DELIVERY` and `GULF_CARD_PAYMENTS` cover Pakistan too (cash on delivery on, cards off).

Pricing: (Zambeel price + PKR 220) ÷ (1 − margin) ÷ (1 − COD tax), rounded up to a price ending in 9.
Example: PKR 820 lint remover → 1,040 ÷ 0.60 ÷ 0.96 = 1,805.56 → **PKR 1,809** (Zambeel suggests PKR 2,288-2,808).
At that price you keep about PKR 700 after Zambeel's cost, delivery and COD tax; one returned parcel costs PKR 220.

## 3. Approve, then chambelli.com/pk goes live

Products arrive as drafts: hub → **Carousels** → "Chambelli Pakistan: ..." → **Approve**. Skipped automatically:
out of stock for Pakistan, Gold-only, supplements and health claims (the same rules as the Gulf, in
[`config/zambeel-map.json`](../config/zambeel-map.json)). A product approved in Saudi Arabia or the UAE is live in
Pakistan too when Zambeel lists it there (one product, a separate PKR price).

On chambelli.com, Pakistan moves from "Coming soon" to products by itself once the hub serves `/v1/catalog/pk`
(chambelli.com repo, `SOON_MARKETS`).

## 4. Orders

Same as [SA-AE.md § 4](SA-AE.md#4-send-orders-to-zambeel): hub → **Orders** → **Zambeel orders** → Pakistan →
**Download Zambeel file** → Zambeel [Orders](https://portal.myzambeel.com/orders) → **Bulk upload orders** → back in
the hub **Mark these as sent to Zambeel**. The file says `Pakistan` in `delivery_country`.

## 5. Before selling for real (not tax advice)

- Returns: in Pakistan the PKR 220 is charged on returned parcels too. Watch the refusal rate in the first weeks
  and raise `PK_MIN_MARGIN_PERCENT` if it is high.
- Test first: place one real cash-on-delivery order to a Pakistan address, upload it to Zambeel, and check it is
  delivered and shows in Zambeel's ledger before telling shoppers.
