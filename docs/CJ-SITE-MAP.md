# CJ categories → websites

`config/cj-site-map.json` decides which CJ Dropshipping categories feed which website.
Change the mapping there; no code change is needed.

## What uses it

| Part                              | What it does                                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CJ shortlist** (GitHub Actions) | Searches each site's `terms` in CJ's **USA warehouse**, keeps products inside the site's `cjCategories`, skips brand names, and writes `shortlist/sites/<slug>.csv` for review. |
| **CJ sync worker** (once a day)   | Labels each synced product with its CJ top-level category, creates a Website row per mapped site, and links up to `productsPerSite` products to each site as **drafts**.        |

Nothing goes live on its own, except your own CJ **Added Products** (below). A linked product stays `DRAFT` (hidden from carousels) until you
approve it on the dashboard's **Website carousels** page. Approving prices it at a 30% margin with
US shipping included (`SITE_US_SHIPPING_COST`) and sets its stock from CJ's US warehouse. Each
sync re-checks that stock, so sold-out products drop off the carousel by themselves.

The carousel has left and right arrows (and works with the keyboard's arrow keys), shows up to 50
products, and hides itself when a site has none approved. The embed code for each site is on the
same dashboard page.

## Added Products go live by themselves

Products you add to your CJ **Added Products** page (My CJ → Products) skip the approval step. Each
daily sync:

1. **Clothing** (CJ "Women's Clothing" or "Men's Clothing", or a title with a shopdress
   `onlyOnSite` word such as "shorts") goes live on **shopdress.us**, and so on
   [chambelli.com/us](https://chambelli.com/us).
2. **Everything else** goes live on **chambelli.com/us only**, in the department of its CJ
   category ([departments](../config/departments.json)). It shows on the dashboard's Website
   carousels page as the site "Chambelli". No other site gets Added Products.
3. Price: 30% margin with US shipping included (`SITE_US_SHIPPING_COST` must be set), stock from
   CJ's US warehouse. No US stock = shown as sold out until CJ restocks. When CJ's cost changes,
   the price is redone the same way the next day, so the margin holds.
4. **Love and Care (Amazon US):** products not on Amazon yet are drafted on the dashboard's
   **Amazon** page. Drafts priced $20–99 are approved at once and appear in the **new listings**
   upload file; others wait there for you. Up to 100 a day (`CJ_ADDED_AMAZON_PER_RUN`).

To take an Added Product off a site, use **Remove** on the Website carousels page; it stays off.

ShopDress (shopdress.us) keeps its own department plan inside `scripts/cj-shortlist.mjs`.

## Sizes and colours

Every CJ size/colour of a US product is its own option on the product page (Dec 2026):

- Chambelli reads the product's CJ variants (`/product/variant/query`) and CJ US-warehouse stock
  per variant (`/product/stock/getInventoryByPid`). Each variant gets its own price (30% margin +
  `SITE_US_SHIPPING_COST`), photo and stock, and keeps its CJ variant id, so an order names the
  exact item. Its SKU is the CJ variant SKU plus `-US`; its name is like `Red / M`.
- The product page shows **Colour** and **Size** pickers. Sold-out or non-existent choices are
  marked and can't be bought; the photo changes to the chosen colour.
- Products with a single CJ variant keep one "Ships from US" option (SKU `{product}-US`).
- New products get their options when they go live; existing products move over in the daily
  refresh (`refreshSiteStock`), which also keeps each option's price and stock current.
- Until a clothing product has been checked (still on the old single option), its page says
  sizes are being added and can't be ordered.
- Orders show the size/colour in the item title (e.g. `Cardigan - Red / M`) and the CJ variant
  SKU, so you can order the right one in CJ.
- If CJ gives no per-size US stock, every size shows the product's US total; CJ's own order
  check is the final word. ([CJ API: product variants](https://developers.cjdropshipping.com/en/api/api2/api/product.html))

The UK, Germany and Canada chapters still use one option per product (phase 2).

## Discontinued products

When CJ says a product was "removed from shelves", the daily sync sets its stock to 0 in every
market and marks it out of stock, so it leaves every carousel and chambelli.com. It is checked
again each day and comes back if CJ lists it again. Other CJ errors (rate limit, API points,
outage) change nothing. Find them in the worker log: "Discontinued by CJ, taken off sale".

## Fields

| Field                | Meaning                                                                                                                                                                                                                                        |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `productsPerSite`    | Most products per site carousel (50).                                                                                                                                                                                                          |
| `minProductsPerSite` | Fewest products a site should have (20); the dashboard flags sites below it.                                                                                                                                                                   |
| `slug`               | Site key used by the widget (`data-site`).                                                                                                                                                                                                     |
| `domain`             | The site's domain.                                                                                                                                                                                                                             |
| `cjCategories`       | CJ top-level categories, spelled as in CJ (e.g. `"Health, Beauty & Hair"`). Case and `&`/`and` don't matter.                                                                                                                                   |
| `terms`              | Search words. The worker searches them in CJ's US warehouse for sites short of products and offers the matches to that site first (most relevant). Also used by the shortlist.                                                                 |
| `titleMatch`         | Optional. A product title must contain one of these as a whole word, plurals included ("safe" matches "Safes" but not "Safety").                                                                                                               |
| `onlyOnSite`         | Optional, top level. `{ "shorts": "shopdress" }`: every CJ **US-warehouse** product whose title has the word is linked to that site (as a draft to approve) and taken off every other site's carousel. China-warehouse items are never linked. |
| `titleExclude`       | Optional. Never link a product whose title contains one of these whole words (e.g. no prescription items).                                                                                                                                     |

## What shoppers see on the carousels

- **Words in `titleExclude` also clean up.** Each sync takes products already on a site whose title
  has one of its `titleExclude` words off that carousel. They show as removed on the hub's
  Carousels page. Putting one back by hand lasts only until the next sync, so remove the word
  first. Removed products don't count toward `productsPerSite`, so the site refills with new
  drafts for you to approve.
- **Supplier notes are hidden.** CJ suppliers sometimes put shipping notes in titles, like
  "(TikTok, temu pick-up service)" or "[Unable ship on weekends, TK/TEMU only…". The carousel and
  the product page leave them out. The hub still shows the full CJ title.
- **Price limit.** A carousel never shows a product priced over `CAROUSEL_MAX_PRICE` (default 500,
  in the site's own currency). CJ lists some items at a placeholder cost near $999, which priced
  them over $1,400. To change the limit, set `CAROUSEL_MAX_PRICE` in `/etc/chambelli/env` and update
  the server ([docs/DEPLOY.md](DEPLOY.md)). Currencies with small units get the limit multiplied so it
  stays near USD 500: PKR ×280, MXN ×18, IDR ×16,000, BRL ×5.5 (PKR 500 alone hid every Pakistan product).
  Set `CAROUSEL_MAX_PRICE_PKR` (or `_MXN`, ...) to choose one yourself.

## Running the shortlist

1. Add the repository secret `CJ_API_KEY` once: **Settings → Secrets and variables → Actions → New
   repository secret**. The key is in CJ under **My CJ → Authorization → API**.
   [GitHub help](https://docs.github.com/actions/security-guides/using-secrets-in-github-actions)
2. **Actions → CJ shortlist → Run workflow**, choose `all`, `shopdress` or `sites`.
3. Open the `cj-shortlist` branch: `shortlist/sites/SUMMARY.txt` shows how many products each site got.

CJ API reference: [Product API](https://developers.cjdropshipping.com/en/api/api2/api/product.html)

## Sites with no CJ match (affiliate-only)

coupondepots.info, ezpass.uk, ticktes.online, desi.markets, luxurytravel.party,
authenticpakusa.com (own store), getservices.ai, bostondaily.us, faujileaks.com,
massmedicalcoding.com, buybeststores.uk (Buy buttons go to Fashtronix Hub).
