# US launch offer: 5% profit until Mar 8, 2027

Shaheen, Dec 8, 2026: "for the next three months I would claim only 5 per cent profit to make it work",
US market only.

|                                             | Share Chambelli keeps       | Example: $10 CJ cost + $5 US shipping |
| ------------------------------------------- | --------------------------- | ------------------------------------- |
| **Now until 11:59 pm Mar 8, 2027 (Boston)** | **5%** of the selling price | **$16.99**                            |
| From Mar 9, 2027                            | 30% (back to normal)        | $21.99                                |

- **Only US prices change** (USD, CJ US warehouse): **chambelli.com/us** and **shopdress.us**, which share the
  same US prices. UK, Europe, Canada, the other chapters and Amazon (Love and Care) are not touched.
- **Every US price covers the payment fee** (Dec 17, 2026). The 5% alone did not: on cheap items the fee was
  more than the profit. A price now never goes below CJ cost + shipping + the PayPal fee (3.49% + 49¢, the
  dearer one; Stripe is 2.9% + 30¢) + **50¢ profit**. Most items under about $65 go up by about $1.
  Change it with `US_FEE_PERCENT`, `US_FEE_FIXED` and `US_MIN_PROFIT` in `packages/pricing/src/us.ts`.
  Extra fees (foreign cards, PayPal Pay Later) and refunds are not covered.
- **Starts by itself** on the first hourly check after the server is updated (`:05` past each hour, and at
  worker start-up), and **ends by itself**: from Mar 9 the hourly check puts every US price back to 30%.
  The daily CJ sync, Approve and new Added Products all use the same rule (`usPrice()`).
- **Christmas sale**: a 15% sale price is higher than the 5% price, so sale products simply sell at the 5%
  price with no crossed-out price while the offer runs.
- To change the end date or the share: `US_LAUNCH_ENDS` / `US_LAUNCH_MARGIN_PERCENT` in
  `packages/pricing/src/us.ts`.

## Compare on Amazon (US product pages)

Every US product page has a **Compare similar items on Amazon** box under the price. It opens amazon.com's
search for the first words of the product name with the Associates tag `get786-20` (new tab,
`rel="sponsored"`), plus the Associates disclosure. No Amazon prices are shown on Chambelli: that needs
Amazon's product API, which Amazon opens after 3 qualifying Associates sales in 180 days
([Amazon Associates](https://affiliate-program.amazon.com/)).

Code: `packages/pricing/src/us.ts` (price rule), `us-db.ts` (hourly apply), `apps/api/public/product.js`
(`compareHtml`). Tests: `tests/us.test.ts`, `tests/sale-db.test.ts`.

After merging: update the server ([DEPLOY.md](DEPLOY.md)). No new tables or settings.
