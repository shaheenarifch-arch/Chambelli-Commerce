# chambelli.com catalog

[chambelli.com](https://chambelli.com) is one store that shows **every live carousel product** from
all Chambelli sites, sorted into departments. Each visitor sees the market of their nearest CJ
warehouse:

| chambelli.com | Chambelli market | CJ warehouse | Currency |
| ------------- | ---------------- | ------------ | -------- |
| `/us`         | US               | US           | USD      |
| `/uk`         | UK               | UK (GB)      | GBP      |
| `/eu`         | DE               | Germany      | EUR      |
| `/ca`         | CA               | Canada       | CAD      |
| `/mx`         | MX               | Mexico       | MXN      |
| `/au`         | AU               | Australia    | AUD      |
| `/my`         | MY               | China        | MYR      |
| `/id`         | ID               | China        | IDR      |
| `/br`         | BR               | China        | BRL      |

Only products you have **approved** (live) on a site's carousel appear. Waiting drafts never do.

## The catalog feed

`GET /v1/catalog/{us|uk|eu|ca|mx|au|my|id|br}` returns, for one market:

- `departments`: slug, name and how many products each has;
- `products`: id, slug, title, photo, lowest in-stock price, currency, department, and the
  carousel `site` it sells through;
- `productPath`: the path of the product pages (`us`, `uk`, `de`, `ca`). A product's page is
  `/{productPath}/p/{slug}?site={site}`, with the existing cart and Stripe/PayPal checkout.

The same rules as the carousels apply: in stock, priced in the market's currency, and under
`CAROUSEL_MAX_PRICE`. The feed is kept in memory and rebuilt every 10 minutes (all four markets are built at startup).
A shopper never waits for a rebuild: an older copy is served at once while a fresh one is built in
the background (`apps/api/src/catalog.ts`).

## Product pages and Google

The server's own product pages (`chambelli.getservices.ai/us/p/...`) and chambelli.com show the same
products. Each server page names its chambelli.com address as the canonical one, so Google lists
chambelli.com and not the server. Brazil (`/br/p/`) is not on chambelli.com yet and keeps the server
address. `STOREFRONT_BASE_URL` changes the store address (default `https://chambelli.com`). Help:
[canonical addresses](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls).

## Departments

Departments live in [`config/departments.json`](../config/departments.json):

- A product whose title contains one of a department's **keywords** goes there first (whole
  words, any case). Islamic Art & Muslim Gifts (`islamic-art`) works this way: words such as
  Islamic, Muslim, Ramadan, Bismillah or Quran pull a product in, whichever site it is on.
- Otherwise a product goes to the department of the **carousel site** it is live on (`sites`).
- Products only on mixed sites (CouponDepots, Boston Daily) go by their **CJ category**
  (`categories`).
- Anything left goes to `fallback` (Home, Kitchen & Furniture).

To move a site to another department, move its slug to that department's `sites` list, open a
pull request, then update the server ([DEPLOY.md](DEPLOY.md)). Each site may appear in only one
department; the tests check this.

## Canada departments (chambelli.com/ca)

Added Dec 9, 2026. chambelli.com/ca has one source per department (`ca-fashion`, `ca-pets`, ...) in
`config/cj-site-map.json`, copied from the Australia sources. They sell the products of the daily
**Canada sync** (`apps/worker/src/canada.ts`): CJ items with stock in a Canadian warehouse, tagged
`canada`, already priced in CAD at your 30% margin with delivery in Canada built in. Plugs that don't
fit Canada (UK, EU, Australian) are kept out.

Turn the sync on in `/etc/chambelli/env`, then re-run the install command ([DEPLOY.md](DEPLOY.md)):

| Setting                    | What it does                                      | Starting value |
| -------------------------- | ------------------------------------------------- | -------------- |
| `CJ_SYNC_CANADA`           | Turns the Canada pass on (in the chapter run)     | `true`         |
| `USD_TO_CAD_RATE`          | Converts CJ's USD cost                            | `1.38`         |
| `CA_SHIPPING_ESTIMATE_CAD` | Average CJ delivery cost inside Canada, in prices | `9`            |

Rate: [USD→CAD](https://wise.com/us/currency-converter/usd-to-cad-rate). Then approve each
"Chambelli Canada: …" source on the hub's **Carousels** page: approval only switches products on (no
CJ lookup), so it is instant. GST/HST is added at checkout only once `CA_GST_HST_REGISTERED=true`.
