# Colours and sizes (every CJ variant)

Every CJ colour/size is its own variant on the Chambelli hub, in every market (US, UK, Germany,
Canada), with its own CJ variant id, price and that market's warehouse stock. Code:
`apps/worker/src/options.ts`, prices in `packages/pricing/src/options.ts`.

## How it works

- Runs at the end of the daily CJ sync (04:00 UTC) for products live on at least one site.
- For each product it reads CJ's variant list and option names (e.g. Color, Size), then stock per
  variant per warehouse country. CJ often leaves the US warehouse out of its per-variant list,
  so those variants are asked one by one; a sold-out size is never shown as in stock.
- Each option gets a variant `<CJ variant SKU>-<market>` (e.g. `CJAB1234-Red-L-US`) named
  "Red / L", priced with that market's own rule:
  - US: 30% margin on CJ cost + `SITE_US_SHIPPING_COST`, ending .99
  - UK / Germany: same as their syncs (rate, delivery, margin, VAT), ending .99. A price change
    waits for your OK on the Carousels page (price hold), exactly like today.
  - Canada: same as the Canada sync.
- The old single "Ships from ..." variant is switched off once options exist (it stays as the
  other syncs' price reference). Approve and the other syncs never switch it back on.
- A product CJ sells in only one option (or more than 40) keeps its single variant; its CJ SKU is
  saved on it for ordering. Re-checked weekly.
- An option CJ stops selling is switched off. If CJ drops to one option, the single variant
  comes back.
- A market whose pricing settings are missing keeps its single variant.

## Settings (`/etc/chambelli/env` on the VM)

| Setting                | Default | What it does                                                               |
| ---------------------- | ------- | -------------------------------------------------------------------------- |
| `CJ_SYNC_OPTIONS`      | `false` | `true` turns the options sync on (it overlaps the US sizes import, PR #59) |
| `OPTIONS_MAX_CJ_CALLS` | `3000`  | CJ requests per run (1 per second; 3000 ≈ 55 minutes)                      |

CJ allows one request per second, so the first full import may take a few nights; each run
stops at the limit and carries on next night, oldest first. Nothing is half-written: a product
that doesn't fit in what's left of the limit waits whole.

## Size charts

Shoppers see CJ's size chart wherever an item comes in sizes (Dec 2026):

- **Product pages** (shopdress.us, chambelli.com): a "Size chart" table under the size picker,
  inches first with cm underneath, plus a short "how to choose" note.
- **Amazon (Love and Care):** the chart goes at the end of the description and in the last bullet.

The worker asks CJ for the chart ([CJ API 1.13](https://developers.cjdropshipping.com/en/api/api2/api/product.html))
for every live product with more than one size/colour, saves it on the product
(`Product.sizeChart`) and re-checks it every 14 days. When CJ has no chart, nothing is shown.

## Sizes on Amazon (Love and Care)

Each product becomes **one Amazon listing with its sizes/colours under it** (Amazon
"variations"): a parent SKU `LC-P-<product SKU>` and a child `LC-<CJ variant SKU>` per size.

- Only sizes CJ stocks in its **US warehouse**, with at least `AMAZON_US_MIN_NEW_LISTING_STOCK`
  units (default 5). Low-stock sizes and anything that would ship from China are left off.
- The new-listings upload file has the parent row first, then a row per size (`parent_child`,
  `parent_sku`, `relationship_type`, `variation_theme`, `size_name`, `color_name`).
  Help: [Amazon variations](https://sellercentral.amazon.com/help/hub/reference/external/G8831).
- Approving or rejecting one size on the hub does the same for all sizes of that product.
- Drafts are approved automatically only when every size is priced in $20–99 and nothing needs
  a look. Sized items with **no size chart** (alert "No size chart") or options that aren't
  clearly sizes/colours ("Check sizes/colours") wait for you.
- Each size's Amazon quantity follows its own CJ US stock in the price & quantity file.
- Parent SKUs in the Seller Central listings report are skipped on import (never sold themselves).

| Setting                           | Default | What it does                                   |
| --------------------------------- | ------- | ---------------------------------------------- |
| `SIZE_CHARTS`                     | `true`  | `false` stops asking CJ for size charts        |
| `SIZE_CHARTS_PER_RUN`             | `200`   | Products checked per run (CJ: 1 request a sec) |
| `AMAZON_US_MIN_NEW_LISTING_STOCK` | `5`     | Fewest US units for a new Amazon size          |

## A new country

Add one row to `OPTION_MARKETS` in `packages/pricing/src/options.ts` (market code, CJ warehouse
country, currency, price rule). Products with that market's single variant then get options too.
