# Chambelli Brazil chapter

Sell CJ products on [chambelli.com/br](https://chambelli.com/br/) in Brazilian reais (BRL). CJ holds almost no
stock in Brazil (survey of Dec 8, 2026: 4 products), so, like Malaysia and Indonesia ([MY-ID.md](MY-ID.md)), the
chapter sells from **CJ's China warehouse**, with delivery from China built into every price. Delivery is shown
as **10 to 20 business days**. One row in `packages/pricing/src/chapters.ts` (`country: "CN"`, `shipTo: "BR"`).

**Who ships:** CJ Dropshipping packs and ships each order from China to the shopper; Correios or a courier
delivers it in Brazil. You place each order in CJ by hand at first (hub → **Website orders**).

**Later:** a local Brazil dropshipper can be added as an extra source next to CJ (like Zambeel for the Gulf).
Dropi (Empreender) only connects to Shopify, Nuvemshop, Loja Integrada and TikTok Shop, not to a custom store,
and pays suppliers by Pix, so it needs a Brazilian CPF/CNPJ and bank account first.

## 1. Turn on the sync

Add these to `/etc/chambelli/env` on the server, then re-run the install command ([DEPLOY.md](DEPLOY.md)):

| Setting                    | What it does                                                      | Starting value |
| -------------------------- | ----------------------------------------------------------------- | -------------- |
| `CJ_SYNC_BR`               | Turns the Brazil pass on (runs after the Malaysia/Indonesia ones) | `true`         |
| `USD_TO_BRL_RATE`          | Converts CJ's USD cost. Update it when the rate moves             | `5.7`          |
| `BR_SHIPPING_ESTIMATE_BRL` | Average CJ delivery cost from China to the shopper, in prices     | `55`           |
| `BR_MIN_MARGIN_PERCENT`    | Minimum margin before tax                                         | `30`           |
| `BR_TAX_PERCENT`           | Tax added on top. Keep `0` (see section 4)                        | `0`            |
| `BR_MIN_PRICE_BRL`         | Skip items cheaper than this                                      | `49`           |

Rate: [USD→BRL](https://wise.com/us/currency-converter/usd-to-brl-rate). Check the delivery estimate against
CJ's shipping calculator from China to Brazil ([CJ shipping calculation](https://cjdropshipping.com/service-fee)).

Only the department searches run (the general China list is too large): each `br-…` source in
`config/cj-site-map.json` searches CJ's China warehouse for its `terms`. US, UK and Australian plugs are kept
out (Brazil uses two-pin plugs), and so are intimate/adult items. Prices end in .99 (R$ 89,99).

## 2. Approve

The 12 "Chambelli Brazil: …" departments appear on the hub's **Carousels** page after the next nightly sync
(11 pm Boston). Approve them one at a time (each checks CJ stock, about 1 second per product).
chambelli.com/br switches from "coming soon" to products within about 30 minutes.

## 3. Checkout

Product pages: `/br/p/{slug}`. **Card only (Stripe)**: PayPal takes BRL only from accounts in Brazil
([PayPal currencies](https://developer.paypal.com/docs/reports/reference/paypal-supported-currencies/)), so the
page hides PayPal and the API refuses it. Check that your Stripe account accepts BRL
([Stripe currencies](https://docs.stripe.com/currencies)). Delivery inside Brazil only, 8-digit CEP
(00000-000) and state required.

**CPF required.** Brazilian customs holds a parcel without the receiver's CPF, so checkout asks for it and
checks its two check digits (error `INVALID_TAX_ID`). It is stored on the delivery address (`Address.taxId`)
and shown under the shopper's name on the hub's **Website orders** page: copy it into the tax ID (CPF) field of
the CJ order. It is never kept for other countries.

## 4. Before selling for real (not tax advice)

Parcels from abroad pay Brazilian import tax and state ICMS on arrival; under the Remessa Conforme rules the
amounts depend on the parcel value and whether the seller is registered. chambelli.com is not registered, so the
product page and order summary show, in Portuguese, an **estimated import tax in reais** (60% import duty plus 17%
state ICMS on the shelf price, about 93% of it), paid by the shopper to Correios on delivery and **not added to the
order total**. Change `BR_IMPORT_DUTY` / `BR_ICMS` at the top of `apps/api/public/product.js` if the rules change. Check CJ's options for Brazil and the
[Receita Federal guide](https://www.gov.br/receitafederal/pt-br/assuntos/aduana-e-comercio-exterior/manuais/remessas-postal-e-expressa)
before scaling up.
