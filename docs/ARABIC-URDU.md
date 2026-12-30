# Arabic and Urdu (Saudi Arabia, UAE, Pakistan)

Since December 2026 the Saudi Arabia and UAE chapters of chambelli.com open in **Arabic** (with English as
the second language), and the Pakistan chapter offers **Urdu** next to English. Arabic and Urdu pages are
right-to-left. Every other chapter is unchanged (English, German, French, Spanish).

| Chapter          | Language menu | Opens in |
| ---------------- | ------------- | -------- |
| chambelli.com/sa | AR · EN       | Arabic   |
| chambelli.com/ae | AR · EN       | Arabic   |
| chambelli.com/pk | EN · اردو     | English  |

The shopper's choice is kept in the browser (`chambelli-lang`) and used by the shop, the help pages and the
product page and checkout from this hub, so the whole visit stays in one language.

## What is translated where

- **Shop, help pages, guides:** the chambelli.com repo (`public/common.js`, `tools/content/ar.py`,
  `tools/content/ur.py`). See that repo's README, section "Arabic and Urdu".
- **Product page and checkout:** `apps/api/public/product.js` (words in the `I18N` table, keyed by the English
  text) and the right-to-left rules at the end of `apps/api/public/product.html`.
- **Product names and descriptions:** made once per product by the worker (`apps/worker/src/translate.ts`)
  and kept in `Product.translations` (`{ "ar": { "title", "description", "src" } }`). The catalog sends the
  Arabic/Urdu name as `titles`; `/v1/products/{slug}?lang=ar` and `/related?lang=ar` send the name and
  description in that language. A product without one shows its English name, never a blank.

## The translation job

- Runs after the Zambeel sync (05:15 UTC) and when the worker starts. It looks at live products in the
  Saudi, UAE (Arabic) and Pakistan (Urdu) chapters and translates the ones with no translation yet, or whose
  English name or description changed since (the `src` hash).
- Uses the cheapest Claude model, **Claude Haiku 5.5** (`TRANSLATE_MODEL`), 8 products per request.
  At US$0.10 / US$0.50 per million input/output tokens a product costs about a tenth of a cent, so the first
  run for about 1,000 products is well under US$1.
- **Spend cap:** `TRANSLATE_DAILY_CAP_USD` (default US$0.10, about US$3 a month, since Dec 30 2026; was US$1) per UTC day. Each run is a `TRANSLATE` sync job with
  its cost in `details.costUsd`; before every request the job adds up today's runs and stops before going over.
  What is left is done the next day.
- **Off** until `ANTHROPIC_API_KEY` is set in `/etc/chambelli/env`. Then restart the worker:
  `sudo docker compose --env-file /etc/chambelli/env -f docker-compose.prod.yml restart worker`.
- Check it: `... logs worker | grep Translations` shows `Translations: N done, N failed, N left, US$x spent`.

Help: [Claude Messages API](https://docs.claude.com/en/api/messages) ·
[Claude pricing](https://docs.claude.com/en/docs/about-claude/pricing)

## Database

`Product.translations` is a new nullable column. The API adds it by itself when it starts
(`prisma db push`, see docs/DEPLOY.md), so deploying is the usual installer run.
