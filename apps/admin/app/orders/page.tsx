import { apiGet } from "../../lib/api";
import {
  checkNow,
  markDelivered,
  markShipped,
  resend,
  saveCjOrder,
  testEmail,
  zambeelSent,
} from "./actions";

export const dynamic = "force-dynamic";

const HELP_URL =
  "https://github.com/shaheenarifch-arch/Chambelli-Commerce/blob/main/docs/ORDER-EMAILS.md";
const ZAMBEEL_HELP_URL =
  "https://github.com/shaheenarifch-arch/Chambelli-Commerce/blob/main/docs/SA-AE.md#4-send-orders-to-zambeel";

/** Saudi Arabia / UAE orders waiting for the Zambeel order file (docs/SA-AE.md). */
type ZambeelSummary = {
  asOf: string;
  markets: Array<{
    market: string;
    name: string;
    currency: string;
    orders: Array<{ id: string; orderNumber: string; total: number; cashOnDelivery: boolean }>;
  }>;
};

type Order = {
  id: string;
  orderNumber: string;
  createdAt: string;
  status: string;
  site: string;
  customerEmail: string | null;
  customerName: string | null;
  /** Delivery country, and the CPF on Brazil orders (customs needs it; copy it into CJ). */
  shipCountry: string | null;
  taxId: string | null;
  total: number;
  currency: string;
  items: Array<{ title: string; quantity: number; supplierType: string }>;
  cjOrderId: string | null;
  cjStatus: string | null;
  trackingNumber: string | null;
  carrier: string | null;
  confirmationEmailAt: string | null;
  shippedEmailAt: string | null;
  deliveredEmailAt: string | null;
};
type Data = {
  email: { configured: boolean; from: string; replyTo: string };
  cjConfigured: boolean;
  orders: Order[];
};

const when = (d: string) =>
  new Date(d).toLocaleString("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  });
const money = (v: number, c: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: c }).format(v);

const TONE: Record<string, string> = {
  PAID: "tone-info",
  SUBMITTED_TO_SUPPLIER: "tone-info",
  PROCESSING: "tone-info",
  SHIPPED: "tone-good",
  DELIVERED: "tone-good",
  VALIDATION_REQUIRED: "tone-warn",
  CANCELLATION_REQUESTED: "tone-bad",
  CANCELED: "tone-bad",
};

function EmailStep({ label, at }: { label: string; at: string | null }) {
  return (
    <div className="stat-note" title={at ? `Sent ${when(at)}` : "Not sent yet"}>
      {at ? "✅" : "◻️"} {label}
      {at ? ` · ${when(at)}` : ""}
    </div>
  );
}

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const r = await apiGet<Data>("/v1/admin/orders");
  const d = r.data;
  const zambeel = await apiGet<ZambeelSummary>("/v1/admin/zambeel/summary");
  const orders = d?.orders ?? [];

  return (
    <main>
      <div>
        <h1>📦 Website orders</h1>
        <p className="sub">
          Paid orders from the Chambelli storefronts. Each customer gets three emails:{" "}
          <b>order confirmed</b> (when payment goes through), <b>shipped</b> (with tracking) and{" "}
          <b>delivered</b>. Shipped and delivered come from CJ automatically every 12 hours, or use
          the buttons below.{" "}
          <a href={HELP_URL} target="_blank" rel="noreferrer">
            How order emails work
          </a>
        </p>
      </div>

      {sp.ok ? <div className="banner ok">{sp.ok}</div> : null}
      {sp.err ? <div className="banner bad">{sp.err}</div> : null}
      {r.error ? (
        <div className="banner bad">
          {r.error === "API_UNREACHABLE"
            ? "Can't reach the Chambelli API. Check that it is running on the server."
            : `The API returned an error: ${r.error}`}
        </div>
      ) : null}

      {d ? (
        <section className="grid3">
          <div className="card step">
            <h2>Emails</h2>
            {d.email.configured ? (
              <p className="help">
                <b>On.</b> Sent from <b>{d.email.from}</b>; customer replies go to{" "}
                <b>{d.email.replyTo}</b>.
              </p>
            ) : (
              <p className="help">
                <b>Off.</b> Add <code>BREVO_API_KEY</code> to <code>/etc/chambelli/env</code> and
                restart.{" "}
                <a href={`${HELP_URL}#1-turn-emails-on`} target="_blank" rel="noreferrer">
                  Step-by-step
                </a>
              </p>
            )}
          </div>
          <div className="card step">
            <h2>See the emails</h2>
            <p className="help">Sends all three emails with a sample order to one inbox.</p>
            <form className="inline">
              <input name="to" type="email" required placeholder="you@example.com" />
              <button
                formAction={testEmail}
                className="secondary small"
                disabled={!d.email.configured}
              >
                Send test emails
              </button>
            </form>
          </div>
          <div className="card step">
            <h2>CJ tracking</h2>
            <p className="help">
              Runs by itself at 12:45 am and 12:45 pm (Boston). Orders are found in CJ by the CJ
              order ID saved below, or by our order number (CH-…) if you used it in CJ.
            </p>
            <form>
              <button formAction={checkNow} className="secondary" disabled={!d.cjConfigured}>
                Check CJ now
              </button>
            </form>
          </div>
        </section>
      ) : null}

      {zambeel.data ? (
        <section className="card">
          <h2>Zambeel orders (Saudi Arabia and UAE)</h2>
          <p className="help">
            Chambelli can&apos;t send orders to Zambeel by itself. Download the file, upload it in{" "}
            <a href="https://portal.myzambeel.com/orders" target="_blank" rel="noreferrer">
              Zambeel → Orders → Bulk upload orders
            </a>{" "}
            and press <b>Send To Zambeel</b> there, then press <b>Mark as sent</b> here so the next
            file leaves them out. Zambeel calls each customer to confirm.{" "}
            <a href={ZAMBEEL_HELP_URL} target="_blank" rel="noreferrer">
              Step-by-step
            </a>
          </p>
          <div className="grid3">
            {zambeel.data.markets.map((m) => (
              <div key={m.market} className="card step">
                <h3>
                  {m.name}: {m.orders.length} waiting
                </h3>
                {m.orders.length ? (
                  <>
                    {m.orders.map((o) => (
                      <div key={o.id} className="stat-note">
                        {o.orderNumber} · {money(o.total, m.currency)} ·{" "}
                        {o.cashOnDelivery ? "cash on delivery" : "paid by card"}
                      </div>
                    ))}
                    <p>
                      <a
                        className="button"
                        href={`/orders/zambeel?m=${m.market}&before=${encodeURIComponent(zambeel.data!.asOf)}`}
                      >
                        Download Zambeel file
                      </a>
                    </p>
                    <form>
                      <input type="hidden" name="market" value={m.market} />
                      {m.orders.map((o) => (
                        <input key={o.id} type="hidden" name="orderId" value={o.id} />
                      ))}
                      <button formAction={zambeelSent} className="secondary small">
                        Mark these {m.orders.length} as sent to Zambeel
                      </button>
                    </form>
                  </>
                ) : (
                  <p className="empty">Nothing to send.</p>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="card">
        <h2>Orders ({orders.length})</h2>
        {orders.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Items</th>
                  <th>CJ and tracking</th>
                  <th>Customer emails</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <b>{o.orderNumber}</b>
                      <div className="stat-note">
                        {o.site} · {when(o.createdAt)}
                      </div>
                      <div className="stat-note">{money(o.total, o.currency)}</div>
                      <span className={`pill ${TONE[o.status] ?? ""}`}>{o.status}</span>
                    </td>
                    <td>
                      {o.customerName ?? "—"}
                      <div className="stat-note">{o.customerEmail ?? "no email"}</div>
                      {o.taxId && (
                        <div className="stat-note">
                          CPF {o.taxId} (copy into the CJ order&apos;s tax ID field;{" "}
                          <a href="https://github.com/shaheenarifch-arch/Chambelli-Commerce/blob/main/docs/BR.md">
                            help
                          </a>
                          )
                        </div>
                      )}
                    </td>
                    <td className="title-cell">
                      {o.items.map((i, n) => (
                        <div key={n} className="stat-note">
                          {i.quantity} × {i.title}
                        </div>
                      ))}
                    </td>
                    <td>
                      <form className="inline">
                        <input type="hidden" name="id" value={o.id} />
                        <input
                          name="cjOrderId"
                          defaultValue={o.cjOrderId ?? ""}
                          placeholder="CJ order ID"
                          aria-label="CJ order ID"
                        />
                        <button formAction={saveCjOrder} className="secondary small">
                          Save
                        </button>
                      </form>
                      {o.cjStatus ? <div className="stat-note">CJ: {o.cjStatus}</div> : null}
                      {o.trackingNumber ? (
                        <div className="stat-note">
                          {o.carrier ? `${o.carrier}: ` : ""}
                          {o.trackingNumber}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <EmailStep label="Confirmed" at={o.confirmationEmailAt} />
                      <EmailStep label="Shipped" at={o.shippedEmailAt} />
                      <EmailStep label="Delivered" at={o.deliveredEmailAt} />
                    </td>
                    <td>
                      {o.status !== "DELIVERED" && o.status !== "CANCELED" ? (
                        <form className="inline">
                          <input type="hidden" name="id" value={o.id} />
                          <input
                            name="trackingNumber"
                            required
                            placeholder="Tracking no."
                            aria-label="Tracking number"
                          />
                          <input name="carrier" placeholder="Carrier" aria-label="Carrier" />
                          <button formAction={markShipped} className="approve small">
                            Shipped
                          </button>
                        </form>
                      ) : null}
                      {o.status === "SHIPPED" ? (
                        <form>
                          <input type="hidden" name="id" value={o.id} />
                          <button formAction={markDelivered} className="approve small">
                            Delivered
                          </button>
                        </form>
                      ) : null}
                      <form className="inline">
                        <input type="hidden" name="id" value={o.id} />
                        <select
                          name="kind"
                          aria-label="Email to resend"
                          defaultValue="confirmation"
                        >
                          <option value="confirmation">Confirmation</option>
                          <option value="shipped">Shipped</option>
                          <option value="delivered">Delivered</option>
                        </select>
                        <button formAction={resend} className="secondary small">
                          Resend
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">No paid website orders yet.</p>
        )}
      </section>
    </main>
  );
}
