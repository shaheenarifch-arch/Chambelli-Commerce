# Chambelli Saudi Arabia and UAE chapters (Zambeel)

Sell on [chambelli.com/sa](https://chambelli.com/sa/) (SAR) and [chambelli.com/ae](https://chambelli.com/ae/) (AED)
with products from [Zambeel](https://www.myzambeel.com), a Gulf dropshipper. CJ holds almost no stock in either
country (survey of Dec 8, 2026: UAE 3, Saudi Arabia 1), while Zambeel has about 18,500 UAE and 11,500 Saudi
products, delivers in **1 to 3 days** and takes **cash on delivery**.

Pakistan (chambelli.com/pk, PKR) runs the same way from Zambeel's Pakistan catalog: [PK.md](PK.md).

How it differs from the CJ chapters ([MX-AU.md](MX-AU.md), [MY-ID.md](MY-ID.md)):

|                     | CJ chapters                         | Saudi Arabia / UAE                                               |
| ------------------- | ----------------------------------- | ---------------------------------------------------------------- |
| Products and prices | CJ API                              | Zambeel's public catalog, read once a day                        |
| Payment             | Card (and PayPal where it takes it) | **Cash on delivery**; cards only once you switch them on         |
| Placing orders      | By hand in CJ                       | Daily **Zambeel order file**, uploaded in Zambeel's portal       |
| Phone number        | Optional                            | **Required** (Zambeel's courier calls every customer to confirm) |

## 1. Set up Zambeel (once, you)

1. Sign in at [portal.myzambeel.com](https://portal.myzambeel.com) (free plan; skip Gold).
2. **Bank Accounts → Add Account**: add the account Zambeel pays you into. A US bank account works
   ("All Others (International)": minimum payout 375 AED, 2-3 business days); PayPal also works (375 AED,
   1 business day). Zambeel pays weekly (Mon-Tue UAE time).
3. **Stores Integration → Manual → Connect Store**: register `chambelli.com`. "Manual" means orders come in
   by CSV file, which is how Chambelli sends them.

## 2. Turn on the syncs

Add to `/etc/chambelli/env` on the server, then re-run the install command ([DEPLOY.md](DEPLOY.md)):

| Setting                                                 | What it does                                                                                                     | Default     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------- |
| `ZAMBEEL_SYNC_SA` / `ZAMBEEL_SYNC_AE`                   | Turns the country's daily Zambeel sync on (05:15 UTC, and at worker start if none finished in the last 20 hours) | off         |
| `SA_SHIPPING_ESTIMATE_SAR` / `AE_SHIPPING_ESTIMATE_AED` | Zambeel's delivery cost per order, built into every price                                                        | `26` / `20` |
| `SA_MIN_MARGIN_PERCENT` / `AE_MIN_MARGIN_PERCENT`       | Minimum margin. Higher than CJ's 30%: a cash-on-delivery refusal still costs you the delivery                    | `40`        |
| `SA_TAX_PERCENT` / `AE_TAX_PERCENT`                     | VAT added on top. Keep `0` until you are registered (Saudi Arabia 15%, UAE 5%)                                   | `0`         |
| `SA_MIN_PRICE_SAR` / `AE_MIN_PRICE_AED`                 | Skip items cheaper than this                                                                                     | `29`        |
| `GULF_CASH_ON_DELIVERY`                                 | Cash on delivery at checkout. Set `false` to turn it off                                                         | on          |
| `GULF_CARD_PAYMENTS`                                    | Card (Stripe) at checkout. **Leave off** until Zambeel confirms how it bills you for card-paid orders            | off         |
| `ZAMBEEL_ASSUMED_STOCK`                                 | Zambeel shows "in stock" but not how many; this many are offered per item                                        | `10`        |
| `ZAMBEEL_ALLOW_CHINA`                                   | Also take products Zambeel ships from China (7-12 days)                                                          | off         |

Delivery costs come from Zambeel's product pages ("Cost Breakdown → Delivery Cost"); check one now and then.
Pricing: (Zambeel price + delivery) ÷ (1 − margin), VAT on top, rounded up to a price ending in 9.
Example: a AED 15 towel + AED 20 delivery at 40% = AED 58.34 → **AED 59** (Zambeel suggests AED 77-95).

## 3. What the sync takes, and approving

Each run reads the whole country catalog (about 75 pages, 2 minutes) from Zambeel's catalog store
([products.myzambeel.com](https://products.myzambeel.com)) and keeps a product when:

- Zambeel sells it in that country, in stock, with a price (not "price on request");
- it doesn't ship from China (unless `ZAMBEEL_ALLOW_CHINA=true`);
- it passes the rules in [`config/zambeel-map.json`](../config/zambeel-map.json): no supplements, no health claims
  (weight loss, hemorrhoid, GLP-1, tinnitus, ...), and no luxury brand names Zambeel's prices make a likely fake
  (a AED 60 "Patek Philippe"). Fakes and medical claims can get a store in trouble in the Gulf. Add words or brands
  to the lists and redeploy;
- its Zambeel product type matches a department source (Fashion, Hair & Beauty, Home & Kitchen,
  Mobile/Computer/Wearables, Toys & Baby, Car, Sports & Outdoors), up to 50 per department, top sellers first.

Each colour/size becomes its own option. New products are **drafts**: on the hub's **Carousels** page choose
"Chambelli Saudi Arabia: ..." or "Chambelli UAE: ..." and press **Approve**. Approval is instant (no CJ check).
chambelli.com/sa and /ae switch from "coming soon" to products within about 30 minutes. Approving a product in
one country also makes it live in the other if it is listed there.

When Zambeel changes a price on an approved product, the new price waits for your OK on the Carousels page (price
hold), like the UK and Germany. When Zambeel stops stocking something, it drops off chambelli.com by itself.

## 4. Send orders to Zambeel

Checkout on /sa and /ae asks for a **mobile number** (Zambeel calls to confirm) and offers **cash on delivery**.
The order is placed straight away (stock is taken) with status `READY_FOR_FULFILLMENT`, and the customer gets the
order confirmation email. Nothing is charged online.

Each day (or whenever orders come in):

1. Hub → **Orders** → **Zambeel orders**: each country shows its waiting orders.
2. **Download Zambeel file**: a CSV in Zambeel's own format (Zambeel's sample file, Dec 2026: order reference,
   name, address, city, country, phone, Zambeel SKU, quantity, price, shipping, discount, total, payment mode,
   product name). One row per item; rows of one order add up to the order total.
3. In Zambeel: [Orders](https://portal.myzambeel.com/orders) → **Bulk upload orders** → select the file →
   **Send To Zambeel**.
4. Back in the hub: **Mark these as sent to Zambeel**, so the next file leaves them out (their status becomes
   `SUBMITTED_TO_SUPPLIER`).
5. When Zambeel ships or delivers, use **Shipped** / **Delivered** on the order to email the customer.

Ask Zambeel support (WhatsApp in the portal) to confirm two things before scaling:

- how an order with **several items** should look in the file (Chambelli repeats the order reference on each row);
- how card-paid orders work (`payment_mode` "Prepaid", `total_amount` 0). Only then set `GULF_CARD_PAYMENTS=true`.

## 5. Before selling for real (not tax advice)

- **VAT:** UAE 5% ([UAE Federal Tax Authority](https://tax.gov.ae)), Saudi Arabia 15%
  ([ZATCA](https://zatca.gov.sa)). Registration and when it is required is your decision; set `*_TAX_PERCENT` once
  registered.
- **Returns and refusals:** cash-on-delivery customers can refuse at the door, and the delivery may still be
  charged to you (ask Zambeel for its return-to-origin fees). The 40% default margin allows for some of that.
  Zambeel also has "zero RTO" / "zero return charges" collections.
- Zambeel's catalog terms: [myzambeel.com](https://www.myzambeel.com).
