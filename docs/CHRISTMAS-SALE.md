# Christmas sale (Dec 2026 – Jan 1, 2027)

About 50 gift products sell at a **15% share** instead of the regular 30%, with the regular price
shown crossed out and a **Sale** tag. Only **US prices** change: **shopdress.us** and
**chambelli.com/us**. Amazon (Love and Care), UK, Germany and Canada prices are not touched.

Example: CJ cost $10 + $5 US shipping → regular **$21.99**, sale **$17.99** ("was $21.99"). Every
sale price still keeps your 15% share, so no order sells at a loss.

## Running it (hub → **Christmas sale**)

1. **Pick ~50 gifts.** Chambelli picks the best live US products across jewelry, winter wear, kids,
   beauty and home, only ones that get cheaper at 15%. Picking again replaces the list.
2. **Check the list.** Untick anything you don't want, then press **Take ticked out**. You can do
   this while the sale is live too: that product goes back to its full price straight away.
3. **Start Christmas sale.** Prices drop right away. The product pages and carousels show the old
   price crossed out.

The sale **ends by itself** at 11:59 pm on **Jan 1, 2027** (Boston time). The worker checks every
hour, so prices are back to normal by about 1 am on Jan 2. To stop sooner, press **End sale now**:
every price goes back straight away.

## What shoppers see

- Product pages and carousels: sale price, regular price crossed out, **Sale** tag.
- chambelli.com/us: a **🎄 Christmas Sale** department, listed first, holds the sale products while
  the sale runs. They go back to their usual department when it ends.
- `GET /v1/sale` and the `sale` field of `GET /v1/catalog/us` return the sale's name and end time
  (or `null`), so a site can show a banner.

## How the prices stay right

- Sale and regular prices are worked out from each option's CJ cost and US shipping, every time.
- The daily CJ sync (04:00 UTC) rewrites US prices at 30%. Right after it reprices a sale product,
  the sale price goes straight back on. An hourly check (`:05` past every hour) catches anything
  else.
- When the sale ends, each option goes back to exactly the price the daily sync would set.

Code: `packages/pricing/src/sale.ts` (price math, gift picking), `packages/pricing/src/sale-db.ts`
(start, keep on, end), `apps/api/src/routes/sale.ts` (hub actions), `apps/admin/app/sale` (hub
page). Tests: `tests/sale.test.ts`, `tests/sale-db.test.ts`, `tests/catalog.test.ts`.

After merging: update the server ([DEPLOY.md](DEPLOY.md)). The two new tables (`Sale`,
`SaleItem`) are added automatically when the API starts. Nothing changes on the sites until you
press **Start**.
