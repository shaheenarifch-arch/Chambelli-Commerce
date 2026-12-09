# Amazon SP-API (Love$Care on Amazon US, Canada, Mexico)

Chambelli talks to Amazon directly through the Selling Partner API once these are set in `.env`
on the VM. Until then everything keeps working through upload files and report uploads on the
Amazon page.

## 1. Keys (Solution Provider Portal)

Portal: [solutionproviderportal.amazon.com](https://solutionproviderportal.amazon.com)

| Setting                   | Where it comes from                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `SPAPI_LWA_CLIENT_ID`     | App row → **View credentials** → Client identifier                                                           |
| `SPAPI_LWA_CLIENT_SECRET` | Same box → **Client secret** (Amazon makes you rotate it; note the deadline shown)                           |
| `SPAPI_REFRESH_TOKEN`     | App row → ▾ next to **Edit App** → **Authorize**                                                             |
| `SPAPI_SELLER_ID`         | Seller Central → Settings → Account Info → Merchant Token                                                    |
| `SPAPI_ENDPOINT`          | Sandbox: `https://sandbox.sellingpartnerapi-na.amazon.com` · Live: `https://sellingpartnerapi-na.amazon.com` |

Never paste these into chat, commits or tickets. Restart the API and worker after changing them.

## 2. Sandbox first

With the sandbox endpoint, Amazon answers with fixed sample data and the real store is never
touched. Check the keys with:

```
GET /v1/admin/amazon/spapi/status
```

`ok: true` plus a marketplace list means login works. In sandbox, order sync and price pushes
are refused on purpose (`SPAPI_SANDBOX_HAS_NO_REAL_ORDERS`, `SPAPI_SANDBOX_CANNOT_CHANGE_LISTINGS`)
and the worker jobs stay off.

## 3. Going live

Production apps need the portal's identity verification, then the profile step with roles.
Request: **Product Listing**, **Pricing**, **Inventory and Order Tracking**. Then create the
production app, authorize it, and swap in its keys plus the live endpoint.

What runs live:

| What                             | When                                                | Endpoint                                                                 |
| -------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------ |
| New and cancelled orders         | every hour at :20 (last 3 days)                     | `POST /v1/admin/amazon/:marketplace/spapi/orders/sync` (`{ "days": 7 }`) |
| Price/quantity from the CJ check | daily 05:15 UTC, only with `SPAPI_PUSH_PRICES=true` | `POST /v1/admin/amazon/:marketplace/spapi/price-quantity`                |

Notes:

- Buyer name, street and phone are restricted data. Without Amazon's restricted role they come
  back empty, so orders synced from the API wait with `ADDRESS_INCOMPLETE` until the Unshipped
  Orders report is uploaded (that fills the address). CJ ordering never runs on a half address.
- Orders already sent to CJ are never changed by the sync.
- New listings still go through the new-listings upload file; the API only changes price and
  quantity of live listings (Printful listings are skipped).

Amazon docs: [SP-API](https://developer-docs.amazon.com/sp-api/docs/) ·
[Sandbox](https://developer-docs.amazon.com/sp-api/docs/the-selling-partner-api-sandbox) ·
[Listings Items API](https://developer-docs.amazon.com/sp-api/docs/listings-items-api-v2021-08-01-reference)
