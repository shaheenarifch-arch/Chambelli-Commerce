# Customer order emails

Every paid website order gets three emails, each sent **once**:

| Email               | When it goes out                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------- |
| **Order confirmed** | As soon as Stripe or PayPal confirms the payment                                              |
| **Shipped**         | When CJ shows the order as shipped with a tracking number (or you mark it shipped in the hub) |
| **Delivered**       | When CJ shows the order as delivered (or you mark it delivered in the hub)                    |

Emails are sent through [Brevo](https://www.brevo.com/) from **agents@getservices.ai** for now
(switch to a chambelli.com address later, see step 4). The sender name is the store's own name
(e.g. "ShopDress"), and customer replies go to the reply-to address. Brevo's free plan covers
300 emails a day, so this costs nothing extra.

Amazon (Love and Care) orders are not emailed by Chambelli: Amazon emails those customers itself.

## 1. Turn emails on

1. **Brevo API key.** Sign in at [app.brevo.com](https://app.brevo.com), then go to
   **SMTP & API → API keys** ([direct link](https://app.brevo.com/settings/keys/api)) and press
   **Generate a new API key**. Name it `chambelli` and copy it.
2. **Verify the sender.** In Brevo go to **Senders, Domains & Dedicated IPs → Senders**
   ([direct link](https://app.brevo.com/senders/list)) and add `agents@getservices.ai`. Brevo sends a
   confirmation email to that mailbox: open it and click the link.
3. **Authenticate the domain (strongly recommended, stops emails landing in spam).** In the same
   Brevo screen open **Domains → Add a domain → getservices.ai**. Brevo shows a few DNS records
   (a TXT code, DKIM and DMARC). Add each one in Cloudflare under
   **getservices.ai → DNS → Records → Add record** (DNS only), then press **Verify** in Brevo.
   Help: [Brevo domain authentication](https://help.brevo.com/hc/en-us/articles/12163873383186).
4. **Server settings.** On the VM, add to `/etc/chambelli/env`:

   ```
   BREVO_API_KEY=xkeysib-...your key...
   MAIL_FROM_EMAIL=agents@getservices.ai
   MAIL_REPLY_TO=agents@getservices.ai
   ```

   Then restart: `sudo docker compose -f docker-compose.prod.yml up -d` (or run
   `deploy/vm-install.sh` again). Later, to send from chambelli.com, verify that address (and
   domain) in Brevo and change `MAIL_FROM_EMAIL` and `MAIL_REPLY_TO`.

5. **Check it works.** Open the hub's **Website orders** page, type your own email under
   **See the emails** and press **Send test emails**. Three emails marked `[TEST]` should arrive
   within a minute (check spam the first time).

Until `BREVO_API_KEY` is set nothing is sent and nothing is marked as sent. Paid orders from the
last 3 days that missed their confirmation (e.g. emails were off, or Brevo was down) get it on the
next 12-hourly run.

## 2. How shipped and delivered are found

Website orders are placed with CJ by hand today (pay in the CJ dashboard). Every 12 hours (12:45 am
and 12:45 pm Boston) the worker asks CJ about each open website order from the last 90 days and
finds it by:

- the **CJ order ID** you save for it on the **Website orders** page, or
- our own **order number** (`CH-2026…`), if you typed that as the order number when creating the
  order in CJ. Then nothing needs to be saved by hand.

When CJ shows **SHIPPED** with a tracking number, the order becomes Shipped and the customer gets
the tracking email (the link opens the carrier's page from CJ, or
[17TRACK](https://www.17track.net/) for any carrier). When CJ shows **DELIVERED**, the order becomes
Delivered and the customer gets the delivered email. If CJ cancels an order, the hub and the worker
log list it so you can refund the customer; the order itself is not changed automatically.

Press **Check CJ now** on the Website orders page to run the check straight away.

## 3. Doing it by hand

On the **Website orders** page, for each order:

- **Shipped**: type the tracking number (and carrier) and press Shipped. Use this for orders not
  placed through CJ, or when CJ is slow to update.
- **Delivered**: shown once an order is shipped.
- **Resend**: sends any of the three emails again (for example if a customer says they didn't get it).

The **Customer emails** column shows a ✅ and the time for every email already sent.
