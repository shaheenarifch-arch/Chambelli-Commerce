import Link from "next/link";
import { apiGet } from "../../lib/api";
import { approve, decidePrices, setActive } from "./actions";

export const dynamic = "force-dynamic";

/** Each carousel should carry 20 to 50 products (config/cj-site-map.json). */
const MIN = 20;
const MAX = 50;
/** Public address of the widget, as sites load it. */
const WIDGET_BASE = process.env.PUBLIC_WIDGET_BASE_URL ?? "https://chambelli.getservices.ai";

type Site = {
  id: string;
  name: string;
  slug: string;
  domain: string;
  active: boolean;
  market: string;
  currency: string;
  live: number;
  waiting: number;
  removed: number;
  priceChanges?: number;
  approving: boolean;
};
type Row = {
  productId: string;
  active: boolean;
  product: {
    id: string;
    title: string;
    imageUrl: string | null;
    status: string;
    category: string;
    variants: Array<{
      id: string;
      price: string;
      quantity: number;
      currency: string;
      pendingPrice: string | null;
      pendingPriceAt: string | null;
    }>;
    supplierProducts: Array<{ supplierPrice: string }>;
  };
};

const usd = (v: string | number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(v));
/** Shows a price in its own currency (GBP on UK sites, EUR on Germany, MXN Mexico, AUD Australia). */
const LOCALE: Record<string, string> = {
  GBP: "en-GB",
  EUR: "en-DE",
  MXN: "es-MX",
  AUD: "en-AU",
  MYR: "en-MY",
  IDR: "id-ID",
  BRL: "pt-BR",
  SAR: "en-SA",
  AED: "en-AE",
};
const money = (v: string | number, currency: string) =>
  new Intl.NumberFormat(LOCALE[currency] ?? "en-US", {
    style: "currency",
    currency,
  }).format(Number(v));

/** Your own sites (not affiliate): shown on the "My own sites" tab. chambelli.com is split by market. */
const OWN = new Set(["shopdress", "bostondaily"]);
/** The 12 chambelli.com markets, each with its own colour (no yellow), in this order. */
const MARKETS: Array<{ key: string; name: string; flag: string; color: string }> = [
  { key: "us", name: "USA", flag: "🇺🇸", color: "#1e3a8a" },
  { key: "uk", name: "UK", flag: "🇬🇧", color: "#b91c1c" },
  { key: "eu", name: "EU", flag: "🇪🇺", color: "#2563eb" },
  { key: "ca", name: "Canada", flag: "🇨🇦", color: "#7f1d1d" },
  { key: "mx", name: "Mexico", flag: "🇲🇽", color: "#15803d" },
  { key: "br", name: "Brazil", flag: "🇧🇷", color: "#0f766e" },
  { key: "ae", name: "UAE", flag: "🇦🇪", color: "#374151" },
  { key: "sa", name: "Saudi Arabia", flag: "🇸🇦", color: "#14532d" },
  { key: "pk", name: "Pakistan", flag: "🇵🇰", color: "#047857" },
  { key: "au", name: "Australia", flag: "🇦🇺", color: "#9a3412" },
  { key: "my", name: "Malaysia", flag: "🇲🇾", color: "#6b21a8" },
  { key: "id", name: "Indonesia", flag: "🇮🇩", color: "#be123c" },
];
/** Which chambelli.com market a site belongs to (null = not a chambelli.com chapter). */
const marketOf = (s: { domain: string }): string | null => {
  if (s.domain === "chambelli.com") return "us";
  const m = /^chambelli\.com\/([a-z]{2})(\/|$)/.exec(s.domain);
  return m ? m[1] : null;
};
/** "Chambelli Australia: Bed & Bath" -> "Bed & Bath"; the main chambelli.com card -> "Main store". */
const shortName = (s: { name: string; domain: string }) =>
  s.domain === "chambelli.com" ? "Main store (all departments)" : (s.name.split(": ")[1] ?? s.name);
const FILTERS: Array<{ key: string; label: string }> = [
  { key: "attention", label: "Needs attention" },
  { key: "waiting", label: "Waiting approval" },
  { key: "short", label: "Short of products" },
  { key: "ready", label: "Ready" },
  { key: "all", label: "All" },
];

export default async function CarouselsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const sites = await apiGet<Site[]>("/v1/admin/sites");
  const selected = sites.data?.find((s) => s.slug === sp.site);
  const all = sites.data ?? [];
  // Tab: "own" (ShopDress, Boston Daily, chambelli.com) or "aff" (affiliate websites).
  const isOwn = (s: Site) => OWN.has(s.slug) || marketOf(s) !== null;
  const tab =
    sp.tab === "aff" || sp.tab === "own" ? sp.tab : selected && !isOwn(selected) ? "aff" : "own";
  const q = (sp.q ?? "").trim().toLowerCase();
  const f = q ? "all" : FILTERS.some((x) => x.key === sp.f) ? sp.f! : "attention";
  const matches = (s: Site) =>
    (!q || `${s.name} ${s.domain}`.toLowerCase().includes(q)) &&
    (f === "all" ||
      (f === "waiting" && s.waiting > 0) ||
      (f === "short" && s.live < MIN) ||
      (f === "ready" && s.live >= MIN) ||
      (f === "attention" && (s.waiting > 0 || s.live < MIN || !!s.priceChanges)));
  const link = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const v = { tab, f: sp.f, q: sp.q, site: sp.site, ...over };
    for (const [k, x] of Object.entries(v)) if (x) p.set(k, x);
    return `/carousels?${p.toString()}`;
  };
  const ownTop = all.filter((s) => OWN.has(s.slug));
  const affiliate = all.filter((s) => !isOwn(s));
  const detail = selected
    ? await apiGet<{ rows: Row[] }>(`/v1/admin/sites/${selected.slug}/products`)
    : { data: null, error: null };
  const rows = detail.data?.rows ?? [];
  const uk = selected?.market === "UK";
  const de = selected?.market === "DE";
  // Mexico/Australia/Malaysia/Indonesia department sources (docs/MX-AU.md, docs/MY-ID.md) work
  // like Germany sites. `from` is the CJ warehouse (China for Malaysia and Indonesia).
  const chapter = (
    {
      MX: { name: "Mexico", flag: "🇲🇽", cur: "MXN", from: "Mexico", doc: "MX-AU" },
      AU: { name: "Australia", flag: "🇦🇺", cur: "AUD", from: "Australia", doc: "MX-AU" },
      MY: { name: "Malaysia", flag: "🇲🇾", cur: "MYR", from: "China", doc: "MY-ID" },
      ID: { name: "Indonesia", flag: "🇮🇩", cur: "IDR", from: "China", doc: "MY-ID" },
      BR: { name: "Brazil", flag: "🇧🇷", cur: "BRL", from: "China", doc: "BR" },
    } as Record<
      string,
      { name: string; flag: string; cur: string; from: string; doc: string } | undefined
    >
  )[selected?.market ?? ""];
  // Saudi Arabia and UAE sources come from Zambeel, already priced by its sync (docs/SA-AE.md).
  const gulf = (
    {
      SA: { name: "Saudi Arabia", flag: "🇸🇦", cur: "SAR" },
      AE: { name: "UAE", flag: "🇦🇪", cur: "AED" },
      PK: { name: "Pakistan", flag: "🇵🇰", cur: "PKR" },
    } as Record<string, { name: string; flag: string; cur: string } | undefined>
  )[selected?.market ?? ""];
  // Canada departments (chambelli.com/ca, Dec 9, 2026): the Canada sync already prices products in
  // CAD from CJ's Canadian warehouses, so Approve only switches them on, like the Gulf sources.
  const canada = selected?.market === "CA";
  // UK/Germany/Mexico/Australia products are live only once they have an in-stock local price.
  // Every site (US included, Dec 11, 2026) needs at least one price in its currency with stock:
  // the shop never shows 0-stock items, so the hub doesn't count them as live either.
  const isLive = (r: Row) =>
    r.active &&
    r.product.status === "ACTIVE" &&
    r.product.variants.some((v) => v.currency === selected?.currency && v.quantity > 0);
  // Not waiting: products known to have no stock (Dec 9, 2026) — every price in this site's
  // currency has 0 in stock, or (US sites) no US stock. The daily sync brings them back.
  const noStock = (r: Row) =>
    (r.product.variants.length > 0 && r.product.variants.every((v) => v.quantity <= 0)) ||
    (!uk && !de && !chapter && !gulf && !canada && r.product.status === "OUT_OF_STOCK");
  const waiting = rows.filter((r) => r.active && !isLive(r) && !noStock(r));
  const live = rows.filter(isLive);
  const removed = rows.filter((r) => !r.active);
  // Price hold: new CJ prices on live UK/Germany products wait here for your OK.
  const priceChanges = live.flatMap((r) =>
    r.product.variants
      .filter((v) => v.currency === selected?.currency && v.pendingPrice !== null)
      .map((v) => ({ row: r, v })),
  );
  const error = sites.error ?? detail.error;
  const embed = selected
    ? `<script async src="${WIDGET_BASE}/widget.js" data-api="${WIDGET_BASE}" data-site="${selected.slug}" data-placement="article-footer" data-title="Shop Chambelli picks"></script>`
    : "";

  return (
    <main>
      <div>
        <h1>Website carousels</h1>
        <p className="sub">
          One Chambelli carousel at the top of each site: {MIN} to {MAX} CJ products from the US
          warehouse, with left and right arrows. Approve products here; nothing shows until you do.
        </p>
      </div>

      {sp.ok ? <div className="banner ok">{sp.ok}</div> : null}
      {sp.err ? <div className="banner bad">{sp.err}</div> : null}
      {error ? (
        <div className="banner bad">
          {error === "API_UNREACHABLE"
            ? "Can't reach the Chambelli API. Check that it is running on the server."
            : `The API returned an error: ${error}`}
        </div>
      ) : null}

      <div className="cx-tabs" role="tablist">
        <Link href={link({ tab: "own" })} className={tab === "own" ? "on" : ""}>
          My own sites <span>{ownTop.length + all.filter((s) => marketOf(s)).length}</span>
        </Link>
        <Link href={link({ tab: "aff" })} className={tab === "aff" ? "on" : ""}>
          Affiliate websites <span>{affiliate.length}</span>
        </Link>
      </div>

      <div className="cx-tools">
        <div className="cx-chips">
          {FILTERS.map((x) => (
            <Link
              key={x.key}
              href={link({ f: x.key, q: undefined })}
              className={f === x.key ? "on" : ""}
            >
              {x.label}
            </Link>
          ))}
        </div>
        <form className="cx-search" action="/carousels">
          <input type="hidden" name="tab" value={tab} />
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Search a site or department…" />
          <button type="submit" className="secondary small">
            Search
          </button>
          {q ? <Link href={link({ q: undefined })}>Clear</Link> : null}
        </form>
      </div>
      <p className="help">
        <b>Needs attention</b> shows only sites with products waiting for your approval, fewer than{" "}
        {MIN} live, or new prices to check. Click a card to open it in the panel on the right.
      </p>

      {!sites.data?.length && !error ? (
        <p className="empty">
          No sites yet. They appear after the next CJ sync reads config/cj-site-map.json.
        </p>
      ) : null}

      <div className={`cx-layout ${selected ? "has-detail" : ""}`}>
        <div className="cx-list" id="top">
          {tab === "own" ? (
            <>
              <div className="sitegrid">
                {ownTop.map((s) => (
                  <SiteCard
                    key={s.id}
                    s={s}
                    href={link({ site: s.slug })}
                    on={s.slug === selected?.slug}
                  />
                ))}
              </div>
              <h2 className="cx-h">chambelli.com · 12 markets</h2>
              <nav className="cx-flags" aria-label="Jump to a market">
                {MARKETS.map((m) => (
                  <a
                    key={m.key}
                    href={`#m-${m.key}`}
                    style={{ borderColor: m.color }}
                    title={m.name}
                  >
                    {m.flag} <span>{m.name}</span>
                  </a>
                ))}
              </nav>
              {MARKETS.map((m) => {
                const depts = all.filter((s) => marketOf(s) === m.key);
                const shown = depts.filter(matches);
                const ready = depts.filter((s) => s.live >= MIN).length;
                const waitingN = depts.reduce((n, s) => n + s.waiting, 0);
                const liveN = depts.reduce((n, s) => n + s.live, 0);
                const open =
                  depts.some((s) => s.slug === selected?.slug) ||
                  (f !== "all" && shown.length > 0) ||
                  !!q;
                return (
                  <details
                    key={m.key}
                    id={`m-${m.key}`}
                    className="cx-market"
                    style={{ ["--mc" as string]: m.color }}
                    open={open}
                  >
                    <summary>
                      <span className="cx-mname">
                        {m.flag} {m.name}
                      </span>
                      <span className="cx-msum">
                        {!depts.length
                          ? "Not started"
                          : liveN === 0 && waitingN === 0
                            ? `${depts.length} ${depts.length === 1 ? "department" : "departments"} · not stocked yet`
                            : `${depts.length} ${depts.length === 1 ? "department" : "departments"} · ${ready} ready · ${liveN} live · ${waitingN} waiting`}
                      </span>
                    </summary>
                    <div className="cx-mbody">
                      {!depts.length ? (
                        <p className="empty">
                          No departments for {m.name} on this page yet. They appear here once the
                          chapter is added to the site map.
                        </p>
                      ) : shown.length ? (
                        <div className="sitegrid small">
                          {shown.map((s) => (
                            <SiteCard
                              key={s.id}
                              s={s}
                              label={shortName(s)}
                              href={link({ site: s.slug })}
                              on={s.slug === selected?.slug}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="empty">
                          Nothing here for this filter.{" "}
                          <Link href={link({ f: "all", q: undefined })}>Show all</Link>
                        </p>
                      )}
                      <a className="cx-top" href="#top">
                        ↑ Back to top
                      </a>
                    </div>
                  </details>
                );
              })}
            </>
          ) : (
            <section className="cx-market cx-aff" style={{ ["--mc" as string]: "#475569" }}>
              <div className="cx-mbody">
                {affiliate.filter(matches).length ? (
                  <div className="sitegrid small">
                    {affiliate.filter(matches).map((s) => (
                      <SiteCard
                        key={s.id}
                        s={s}
                        href={link({ site: s.slug })}
                        on={s.slug === selected?.slug}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="empty">
                    Nothing here for this filter.{" "}
                    <Link href={link({ f: "all", q: undefined })}>Show all</Link>
                  </p>
                )}
              </div>
            </section>
          )}
        </div>

        <div className="cx-detail">
          {!selected ? (
            <div className="card">
              <p className="empty">
                Pick a site or department on the left to see and approve its products.
              </p>
            </div>
          ) : null}
          {selected ? (
            <>
              <section className="cx-stack">
                <div className="card step">
                  <div className="toolbar">
                    <h2>
                      {selected.name} · {live.length} live of {MIN}–{MAX}
                    </h2>
                    <Link href={link({ site: undefined })} className="cx-close">
                      Close ✕
                    </Link>
                  </div>
                  {uk ? (
                    <p className="help">
                      🇬🇧 <b>UK site</b>: <b>Approve</b> prices each product in GBP at your 30%
                      margin with UK delivery (and VAT, if set) built in, checks CJ&apos;s UK
                      warehouse stock, and puts it live. Products with no UK stock stay waiting.
                      Settings:{" "}
                      <a
                        href="https://github.com/shaheenarifch-arch/Chambelli-Commerce/blob/main/docs/UK.md"
                        target="_blank"
                        rel="noreferrer"
                      >
                        UK guide
                      </a>
                      .
                    </p>
                  ) : de ? (
                    <p className="help">
                      🇩🇪 <b>Germany site</b>: <b>Approve</b> prices each product in EUR at your 30%
                      margin with delivery in Germany (and VAT, if set) built in, checks CJ&apos;s
                      German warehouse stock, and puts it live. Products with no German stock stay
                      waiting. Settings:{" "}
                      <a
                        href="https://github.com/shaheenarifch-arch/Chambelli-Commerce/blob/main/docs/DE.md"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Germany guide
                      </a>
                      .
                    </p>
                  ) : canada ? (
                    <p className="help">
                      🇨🇦 <b>Canada source</b>: products come from CJ&apos;s Canadian warehouses,
                      already priced in CAD by the daily Canada sync at your 30% margin with
                      delivery in Canada built in. <b>Approve</b> puts the ones in stock live on
                      chambelli.com/ca. Settings (USD_TO_CAD_RATE, CA_SHIPPING_ESTIMATE_CAD,
                      CJ_SYNC_CANADA):{" "}
                      <a
                        href="https://github.com/shaheenarifch-arch/Chambelli-Commerce/blob/main/docs/CHAMBELLI-COM.md"
                        target="_blank"
                        rel="noreferrer"
                      >
                        chambelli.com guide
                      </a>
                      .
                    </p>
                  ) : gulf ? (
                    <p className="help">
                      {gulf.flag} <b>{gulf.name} source (Zambeel)</b>: products and prices come from
                      Zambeel&apos;s daily sync, already in {gulf.cur} with Zambeel&apos;s delivery
                      and your margin built in. <b>Approve</b> puts them live on chambelli.com; ones
                      Zambeel has run out of stay waiting. Approving a product here also makes it
                      live in the other Gulf country if it is listed there. Settings and the Zambeel
                      order file:{" "}
                      <a
                        href="https://github.com/shaheenarifch-arch/Chambelli-Commerce/blob/main/docs/SA-AE.md"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Saudi Arabia and UAE guide
                      </a>
                      .
                    </p>
                  ) : chapter ? (
                    <p className="help">
                      {chapter.flag} <b>{chapter.name} source</b>: <b>Approve</b> prices each
                      product in {chapter.cur} at your 30% margin with delivery in {chapter.name}{" "}
                      (and tax, if set) built in, checks CJ&apos;s {chapter.from} warehouse stock,
                      and puts it live on chambelli.com. Products with no stock there stay waiting.
                      Settings:{" "}
                      <a
                        href={`https://github.com/shaheenarifch-arch/Chambelli-Commerce/blob/main/docs/${chapter.doc}.md`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {chapter.name} guide
                      </a>
                      .
                    </p>
                  ) : (
                    <p className="help">
                      <b>Approve</b> prices each product at your US share (5% until Mar 8, 2027,
                      then 30%) with US shipping built in, checks CJ&apos;s US warehouse stock, and
                      puts it live. Products CJ has no US stock for stay off. Tick products to
                      approve just those, or approve everything waiting (up to {MAX} at a time).
                    </p>
                  )}
                  <p className="help">
                    CJ allows about one request per second: approve <b>one site at a time</b>.
                  </p>
                  <form action={approve}>
                    <input type="hidden" name="site" value={selected.slug} />
                    <input
                      type="hidden"
                      name="market"
                      value={uk ? "UK" : de ? "DE" : (selected.market ?? "US")}
                    />
                    <button
                      type="submit"
                      className="approve"
                      disabled={selected.approving || !waiting.length}
                    >
                      {selected.approving ? "Approving…" : `Approve all ${waiting.length} waiting`}
                    </button>
                  </form>
                </div>
                <details className="card step">
                  <summary>
                    <h2>Put the carousel on {selected.domain}</h2>
                  </summary>
                  <p className="help">
                    Paste this once at the <b>top</b> of the site&apos;s pages, above the Amazon and
                    affiliate sections. It only shows approved products, and it hides itself if
                    there are none.
                  </p>
                  <pre className="code">{embed}</pre>
                </details>
              </section>

              {uk || de ? (
                <section className="card">
                  <form>
                    <input type="hidden" name="site" value={selected.slug} />
                    <div className="toolbar">
                      <h2>New prices waiting for your OK ({priceChanges.length})</h2>
                      {priceChanges.length ? (
                        <>
                          <button
                            formAction={decidePrices}
                            name="accept"
                            value="true"
                            className="approve small"
                          >
                            Accept ticked prices
                          </button>
                          <button
                            formAction={decidePrices}
                            name="accept"
                            value="false"
                            className="secondary small"
                          >
                            Keep current prices
                          </button>
                        </>
                      ) : null}
                    </div>
                    <p className="help">
                      When CJ&apos;s cost changes, the 6-hourly sync works out a new price but does
                      not change what shoppers see. It waits here until you accept it. If you keep
                      the current price, that same new price is not offered again. Sold-out products
                      still come off the carousel by themselves.
                    </p>
                    {priceChanges.length ? (
                      <div className="pgrid">
                        {priceChanges.map(({ row, v }) => (
                          <label key={v.id} className="pcard">
                            <input type="checkbox" name="variantId" value={v.id} />
                            {row.product.imageUrl ? (
                              <img src={row.product.imageUrl} alt="" loading="lazy" />
                            ) : (
                              <span className="noimg">No photo</span>
                            )}
                            <span className="ptitle">{row.product.title}</span>
                            <span className="stat-note">
                              Now {money(v.price, v.currency)} · new{" "}
                              {money(v.pendingPrice!, v.currency)}
                              {v.pendingPriceAt
                                ? ` · since ${new Date(v.pendingPriceAt).toLocaleDateString("en-US")}`
                                : ""}
                            </span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      <p className="empty">No price changes waiting.</p>
                    )}
                  </form>
                </section>
              ) : null}

              {[
                { title: "Waiting for approval", list: waiting, kind: "waiting" },
                { title: "Live on the carousel", list: live, kind: "live" },
                { title: "Removed", list: removed, kind: "removed" },
              ].map(({ title, list, kind }) =>
                list.length || kind === "waiting" ? (
                  <section className="card" key={kind}>
                    <form>
                      <input type="hidden" name="site" value={selected.slug} />
                      <input
                        type="hidden"
                        name="market"
                        value={uk ? "UK" : de ? "DE" : (selected.market ?? "US")}
                      />
                      <input
                        type="hidden"
                        name="active"
                        value={kind === "removed" ? "true" : "false"}
                      />
                      <div className="toolbar">
                        <h2>
                          {title} ({list.length})
                        </h2>
                        {kind === "waiting" && list.length ? (
                          <button
                            formAction={approve}
                            className="approve small"
                            disabled={selected.approving}
                          >
                            Approve ticked
                          </button>
                        ) : null}
                        {list.length ? (
                          <button
                            formAction={setActive}
                            className={kind === "removed" ? "secondary small" : "reject small"}
                          >
                            {kind === "removed" ? "Put ticked back" : "Remove ticked"}
                          </button>
                        ) : null}
                      </div>
                      {list.length ? (
                        <div className="pgrid">
                          {list.map((r) => {
                            // Stock across all sizes/colours in this site's currency, not just the first one.
                            const local = r.product.variants.filter(
                              (x) => x.currency === selected?.currency,
                            );
                            const v =
                              local.find((x) => x.quantity > 0) ??
                              local[0] ??
                              r.product.variants[0];
                            const stock = local.reduce((n, x) => n + Math.max(0, x.quantity), 0);
                            const inStockN = local.filter((x) => x.quantity > 0).length;
                            const cost = r.product.supplierProducts[0]?.supplierPrice;
                            return (
                              <label key={r.productId} className="pcard">
                                <input type="checkbox" name="productId" value={r.productId} />
                                {r.product.imageUrl ? (
                                  <img src={r.product.imageUrl} alt="" loading="lazy" />
                                ) : (
                                  <span className="noimg">No photo</span>
                                )}
                                <span className="ptitle">{r.product.title}</span>
                                <span className="stat-note">
                                  {v
                                    ? local.length > 1
                                      ? `${money(v.price, v.currency)} · ${stock} in stock (${inStockN} of ${local.length} options)`
                                      : `${money(v.price, v.currency)} · ${stock} in stock`
                                    : cost
                                      ? `CJ cost ${usd(cost)}`
                                      : "No CJ price"}
                                  {!uk && !de && r.product.status === "OUT_OF_STOCK"
                                    ? " · no US stock"
                                    : ""}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="empty">
                          Nothing waiting. The CJ sync links up to {MAX} matching products to each
                          site once a day (11 pm Boston).
                        </p>
                      )}
                    </form>
                  </section>
                ) : null,
              )}
            </>
          ) : null}
        </div>
      </div>

      <details className="card cx-help">
        <summary>
          <h2>Setup &amp; help: how it works</h2>
        </summary>
        <ul className="help-list">
          <li>
            Which CJ categories feed which site is set in <code>config/cj-site-map.json</code> (
            <a
              href="https://github.com/shaheenarifch-arch/Chambelli-Commerce/blob/main/docs/CJ-SITE-MAP.md"
              target="_blank"
              rel="noreferrer"
            >
              guide
            </a>
            ). firearmsafety.us only takes safety and protective gear (safes, rifle safes and
            lockers, gun locks, fingerprint and keypad locks, child-safety locks and cabinets,
            helmets, shields, hearing and eye protection, night vision, flashlights, first aid); no
            weapons, ammo or body armor; medicalsupplie.com only everyday non-prescription supplies.
          </li>
          <li>
            Only CJ US-warehouse stock is sold; a product goes off the carousel by itself when its
            stock runs out.
          </li>
          <li>
            Prices include CJ US shipping (<code>SITE_US_SHIPPING_COST</code> on the server) and
            keep at least a 30% margin (US: 5% until Mar 8, 2027, the launch offer, then 30%;
            docs/US-LAUNCH-PRICES.md).
          </li>
        </ul>
      </details>
    </main>
  );
}

function SiteCard({ s, href, on, label }: { s: Site; href: string; on: boolean; label?: string }) {
  const pct = Math.min(100, Math.round((s.live / MAX) * 100));
  return (
    <Link href={href} className={`sitecard ${on ? "on" : ""}`}>
      <span className="market-name">{label ?? s.name}</span>
      {label ? null : <span className="market-stats">{s.domain}</span>}
      <span className="bar" aria-hidden="true">
        <span style={{ width: `${pct}%` }} className={s.live >= MIN ? "full" : ""} />
      </span>
      <span className="market-stats">
        {s.live} live · {s.waiting} waiting{" "}
        {s.live < MIN ? (
          <span className="pill FAILED">needs {MIN - s.live} more</span>
        ) : (
          <span className="pill tone-good">ready</span>
        )}
        {s.priceChanges ? (
          <span className="pill tone-info">{s.priceChanges} new prices</span>
        ) : null}
      </span>
    </Link>
  );
}
