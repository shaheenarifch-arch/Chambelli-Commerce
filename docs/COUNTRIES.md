# Chambelli in every country where CJ has stock

Goal (Shaheen, Dec 2026): a Chambelli chapter wherever CJ holds sellable stock in a local
warehouse, so delivery is fast and can be included in the price.

## Step 1: the warehouse survey (done in code)

- `apps/worker/src/survey.ts` asks CJ how many products have stock in each of ~40 warehouse
  countries (one request per country, about a minute).
- Runs at the start of the daily CJ sync, at most once a week, so it never overlaps other CJ
  calls.
- Results: hub dashboard → **CJ stock by country** (also `GET /v1/admin/cj/warehouses`).
  "possible new chapter" = stock there and no chapter yet.

## Step 2: new chapters (next, from the survey)

- EU countries join the Europe chapter (`chambelli.com/eu`, EUR) with their own delivery estimate.
- Each other country with real stock: one row in `OPTION_MARKETS`
  (`packages/pricing/src/options.ts`: currency, delivery, margin), a chambelli.com path, and
  checkout in that currency (Stripe/PayPal). Every chapter gets its own colours/sizes and stock
  ([VARIANTS.md](VARIANTS.md)).
- Tax registration (Australia GST, Gulf VAT, EU VAT, ...) is Shaheen's decision per country;
  each country's plan says whether it can start before registering.

## Dec 8, 2026: first survey and the chapters built from it

| Country             | In stock    | Chapter                                                                  |
| ------------------- | ----------- | ------------------------------------------------------------------------ |
| Mexico              | 5,317       | chambelli.com/mx, MXN ([MX-AU.md](MX-AU.md))                             |
| Australia           | 1,239       | chambelli.com/au, AUD ([MX-AU.md](MX-AU.md))                             |
| Spain / Poland      | 6,318 / 904 | could join the Europe chapter (/eu)                                      |
| Malaysia, Indonesia | 1, 0        | chambelli.com/my, /id from CJ China stock ([MY-ID.md](MY-ID.md))         |
| UAE, Saudi Arabia   | 3, 1        | chambelli.com/ae (AED) and /sa (SAR) from Zambeel ([SA-AE.md](SA-AE.md)) |
| Pakistan            | 0           | chambelli.com/pk (PKR) from Zambeel ([PK.md](PK.md))                     |
| Brazil              | 4           | chambelli.com/br, BRL, from CJ China stock ([BR.md](BR.md))              |
