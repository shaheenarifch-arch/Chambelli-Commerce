import { apiGet } from "../../lib/api";
import { end, pick, setIncluded, start } from "./actions";

export const dynamic = "force-dynamic";

const HELP_URL =
  "https://github.com/shaheenarifch-arch/Chambelli-Commerce/blob/main/docs/CHRISTMAS-SALE.md";

type Item = {
  productId: string;
  group: string;
  included: boolean;
  title: string;
  imageUrl: string | null;
  slug: string;
  prices: { price: number; regular: number; sale: number } | null;
};
type SaleInfo = {
  name: string;
  marginPercent: number;
  live: boolean;
  startsAt: string | null;
  endsAt: string;
  endedAt: string | null;
};

const usd = (v: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v);
const when = (d: string) =>
  new Date(d).toLocaleString("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  });
const GROUPS: Record<string, string> = {
  jewelry: "Jewelry",
  winter: "Winter wear",
  kids: "Kids",
  beauty: "Beauty",
  home: "Home",
};

export default async function SalePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const r = await apiGet<{ sale: SaleInfo | null; items: Item[] }>("/v1/admin/sale");
  const sale = r.data?.sale ?? null;
  const items = r.data?.items ?? [];
  const inSale = items.filter((i) => i.included);
  const out = items.filter((i) => !i.included);
  const ended = !!sale?.endedAt;

  return (
    <main>
      <div>
        <h1>🎄 Christmas Sale</h1>
        <p className="sub">
          About 50 gifts at a <b>15% share</b> instead of 30%, with the regular price crossed out,
          on <b>shopdress.us</b> and <b>chambelli.com/us</b>. Amazon prices are not touched. The
          sale ends by itself at the end of Jan 1, 2027 (Boston time). While the US 5% launch offer
          runs (until Mar 8, 2027) every US price is already lower than the 15% sale price, so sale
          products simply sell at the 5% price.{" "}
          <a href={HELP_URL} target="_blank" rel="noreferrer">
            How the sale works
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

      <section className="grid3">
        <div className="card step">
          <h2>1. Pick the gifts</h2>
          <p className="help">
            Chambelli picks the best-selling live US products across jewelry, winter wear, kids,
            beauty and home: only ones that get cheaper at a 15% share. Picking again replaces the
            list (not while the sale is live).
          </p>
          <form>
            <button formAction={pick} className="secondary" disabled={sale?.live || ended}>
              {items.length ? "Pick again" : "Pick ~50 gifts"}
            </button>
          </form>
        </div>
        <div className="card step">
          <h2>2. Check the list</h2>
          <p className="help">
            Untick anything you don&apos;t want on sale below. You can do this while the sale is
            live too: a product you take out goes back to its full price within a minute.
          </p>
          <p className="stat-note">
            {inSale.length} in the sale · {out.length} taken out
          </p>
        </div>
        <div className="card step">
          <h2>3. Start or end</h2>
          {ended ? (
            <p className="help">Ended {when(sale!.endedAt!)}. All prices are back to regular.</p>
          ) : sale?.live ? (
            <>
              <p className="help">
                <b>Live</b> since {sale.startsAt ? when(sale.startsAt) : "now"}. Ends{" "}
                {when(sale.endsAt)}. Ending early puts every price back straight away.
              </p>
              <form>
                <button formAction={end} className="reject">
                  End sale now
                </button>
              </form>
            </>
          ) : (
            <>
              <p className="help">
                Start lowers the {inSale.length} ticked products&apos; prices right away. The daily
                CJ sync keeps them at 15% if CJ&apos;s cost changes.
              </p>
              <form>
                <button formAction={start} className="approve" disabled={!inSale.length}>
                  Start Christmas sale
                </button>
              </form>
            </>
          )}
        </div>
      </section>

      {[
        { title: "In the sale", list: inSale, included: false, label: "Take ticked out" },
        { title: "Taken out", list: out, included: true, label: "Put ticked back in" },
      ].map(({ title, list, included, label }) =>
        list.length || title === "In the sale" ? (
          <section className="card" key={title}>
            <form>
              <input type="hidden" name="included" value={String(included)} />
              <div className="toolbar">
                <h2>
                  {title} ({list.length})
                </h2>
                {list.length && !ended ? (
                  <button
                    formAction={setIncluded}
                    className={included ? "secondary small" : "reject small"}
                  >
                    {label}
                  </button>
                ) : null}
              </div>
              {list.length ? (
                <div className="pgrid">
                  {list.map((i) => (
                    <label key={i.productId} className="pcard">
                      <input type="checkbox" name="productId" value={i.productId} />
                      {i.imageUrl ? (
                        <img src={i.imageUrl} alt="" loading="lazy" />
                      ) : (
                        <span className="noimg">No photo</span>
                      )}
                      <span className="ptitle">{i.title}</span>
                      <span className="stat-note">
                        {GROUPS[i.group] ?? "Gift"} ·{" "}
                        {i.prices
                          ? `${usd(i.prices.sale)} (was ${usd(i.prices.regular)}, save ${usd(
                              i.prices.regular - i.prices.sale,
                            )})`
                          : "out of stock now"}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="empty">Nothing picked yet. Press “Pick ~50 gifts” above.</p>
              )}
            </form>
          </section>
        ) : null,
      )}
    </main>
  );
}
