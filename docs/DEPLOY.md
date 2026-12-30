# Deploying Chambelli on the Google Cloud VM

Chambelli runs on the same Google Cloud VM as Bhaddru (agent.getservices.ai), in Docker,
behind the VM's existing Caddy web server. Nothing else on the VM is changed.

| What                | Where                                                                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Admin dashboard     | `https://chambelli.getservices.ai` (sign-in page, user `shaheen`; password is `ADMIN_DASHBOARD_PASSWORD` in `/etc/chambelli/env`) |
| Public API + widget | `https://chambelli.getservices.ai/v1/...`, `/widget.js`                                                                           |
| Health check        | `https://chambelli.getservices.ai/health`                                                                                         |
| Code                | `/opt/chambelli`                                                                                                                  |
| Secrets             | `/etc/chambelli/env` (root only)                                                                                                  |
| Caddy site          | `/etc/caddy/conf.d/chambelli.caddy`                                                                                               |

Containers: `postgres`, `redis`, `api` (127.0.0.1:8098), `admin` (127.0.0.1:3005) and
`worker` (CJ sync every six hours). Bhaddru keeps port 8080.

## 1. DNS (once)

Add an **A record** for `chambelli` pointing to the VM's external IP, in the DNS for
getservices.ai (the same place `agent` and `live` are set up). Find the IP in the
[Google Cloud console → VM instances](https://console.cloud.google.com/compute/instances).

## 2. Install or update

Open the VM's SSH window (Google Cloud console → VM instances → **SSH**) and run:

```bash
curl -fsSL https://raw.githubusercontent.com/shaheenarifch-arch/Chambelli-Commerce/main/deploy/vm-install.sh | sudo bash
```

The first run installs Docker if needed, creates `/etc/chambelli/env` with fresh secrets,
downloads the app image, starts everything and prints the dashboard address. It never prints the password; to see it, run
`sudo grep ADMIN_DASHBOARD_PASSWORD /etc/chambelli/env`.
Run the same command again any time to update to the latest `main` (about a minute).

**Where the image comes from.** The VM has only 1 GB of memory, too little to build the app
(installing its packages freezes the VM). So GitHub builds it: every merge to `main` runs the
**image** workflow ([Actions tab](https://github.com/shaheenarifch-arch/Chambelli-Commerce/actions/workflows/image.yml)),
which publishes `ghcr.io/shaheenarifch-arch/chambelli-commerce:latest`. Wait for that run to
finish (green tick, about 5 minutes) before running the update command. Free for public repos.

- **One time:** after the first run, make the package public so the VM can download it without
  a password: [your packages](https://github.com/shaheenarifch-arch?tab=packages) →
  **chambelli-commerce** → **Package settings** → **Change visibility** → **Public**.
  ([GitHub help](https://docs.github.com/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility#configuring-visibility-of-packages-for-your-personal-account))
  To keep it private instead, add `GHCR_TOKEN=<token with read:packages>` to `/etc/chambelli/env`.
- To build on the VM anyway (slow): `curl -fsSL …/vm-install.sh | sudo CHAMBELLI_BUILD_LOCAL=1 bash`.

## 3. Add keys

Edit the secrets file, then re-run the install command:

```bash
sudo nano /etc/chambelli/env
```

- `CJ_API_KEY`: your CJ API key, from CJ → **My CJ → Authorization → API**
  ([CJ help](https://developers.cjdropshipping.com/en/api/api2/api/auth.html)). With it set,
  Chambelli gets the CJ access token itself, saves it in the database (table `CjToken`, shared by
  the API and the worker) and renews it a day before it expires, so you never paste a token again.
  The worker also checks it every night at 03:15 UTC.
- `CJ_ACCESS_TOKEN`: optional with `CJ_API_KEY`. Without an API key it is the fixed token used for
  every CJ call, and must be replaced by hand when it expires (symptom: CJ sync **FAILED** on the
  hub and CJ errors on the Amazon page).
- `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET`: sandbox app keys from
  [PayPal Developer → Apps & Credentials](https://developer.paypal.com/dashboard/applications/sandbox).
  For real payments use the **Live** tab's app keys and set `PAYPAL_BASE_URL=https://api-m.paypal.com`.
  Add a webhook in the app pointing to `https://chambelli.getservices.ai/v1/webhooks/paypal`
  (events `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.DENIED`, `PAYMENT.CAPTURE.DECLINED`) and put its ID in `PAYPAL_WEBHOOK_ID`.
- Card payments (Stripe), shown next to PayPal at checkout:
  - `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` from
    [Stripe Dashboard → Developers → API keys](https://dashboard.stripe.com/apikeys)
    (`sk_test_…`/`pk_test_…` for test mode, `sk_live_…`/`pk_live_…` for real payments).
  - `STRIPE_WEBHOOK_SECRET`: add an endpoint at
    [Stripe → Webhooks](https://dashboard.stripe.com/webhooks) for
    `https://chambelli.getservices.ai/v1/webhooks/stripe` with events `payment_intent.succeeded`,
    `payment_intent.payment_failed` and `payment_intent.canceled`, then copy its signing secret (`whsec_…`).
- After editing `/etc/chambelli/env`, restart the API:
  `sudo docker compose --env-file /etc/chambelli/env -f docker-compose.prod.yml up -d api`.
  The product page says "Test mode" while keys are test keys and hides that notice once a live key is set.

## Useful commands

```bash
cd /opt/chambelli
sudo docker compose --env-file /etc/chambelli/env -f docker-compose.prod.yml ps
sudo docker compose --env-file /etc/chambelli/env -f docker-compose.prod.yml logs -f api
sudo docker compose --env-file /etc/chambelli/env -f docker-compose.prod.yml exec api pnpm db:seed   # sample data, optional
```

## Notes

- The database schema is synced with `prisma db push` when the API starts. It refuses
  changes that would drop data, so a risky schema change stops the API instead of losing rows.
- Read [Before taking real orders](../README.md#before-taking-real-orders) before going live.
