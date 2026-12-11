"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { apiPost } from "../../lib/api";

function back(form: FormData, msg: string, ok: boolean): never {
  const q = new URLSearchParams({ site: String(form.get("site") ?? ""), [ok ? "ok" : "err"]: msg });
  revalidatePath("/carousels");
  redirect(`/carousels?${q}`);
}

const HELP: Record<string, string> = {
  SITE_SHIPPING_COST_NOT_SET:
    "Set SITE_US_SHIPPING_COST on the server first (CJ US shipping per unit).",
  UK_PRICING_NOT_SET:
    "UK site: set USD_TO_GBP_RATE and UK_SHIPPING_ESTIMATE_GBP on the server first (see docs/UK.md).",
  DE_PRICING_NOT_SET:
    "Germany site: set USD_TO_EUR_RATE and DE_SHIPPING_ESTIMATE_EUR on the server first (see docs/DE.md).",
  MX_PRICING_NOT_SET:
    "Mexico source: set USD_TO_MXN_RATE and MX_SHIPPING_ESTIMATE_MXN on the server first (see docs/MX-AU.md).",
  AU_PRICING_NOT_SET:
    "Australia source: set USD_TO_AUD_RATE and AU_SHIPPING_ESTIMATE_AUD on the server first (see docs/MX-AU.md).",
  MY_PRICING_NOT_SET:
    "Malaysia source: set USD_TO_MYR_RATE and MY_SHIPPING_ESTIMATE_MYR on the server first (see docs/MY-ID.md).",
  ID_PRICING_NOT_SET:
    "Indonesia source: set USD_TO_IDR_RATE and ID_SHIPPING_ESTIMATE_IDR on the server first (see docs/MY-ID.md).",
  BR_PRICING_NOT_SET:
    "Brazil source: set USD_TO_BRL_RATE and BR_SHIPPING_ESTIMATE_BRL on the server first (see docs/BR.md).",
  CJ_NOT_CONFIGURED: "CJ is not connected on the server (set CJ_API_KEY in /etc/chambelli/env).",
};

/** Approve the ticked products, or every waiting product when none are ticked. */
export async function approve(form: FormData) {
  const ids = form.getAll("productId").map(String).filter(Boolean);
  const r = await apiPost<{ started: boolean; count?: number }>(
    `/v1/admin/sites/${form.get("site")}/approve`,
    ids.length ? { productIds: ids } : {},
  );
  if (r.error) back(form, HELP[r.error] ?? r.error, false);
  if (!r.data!.started) back(form, "Approval is already running for this site.", true);
  // Canada (already priced in CAD by the Canada sync): instant, no CJ stock check.
  if (String(form.get("market")) === "CA")
    back(
      form,
      `${r.data!.count} products are live. chambelli.com/ca shows them within about 30 minutes. Ones out of stock in Canada stay waiting.`,
      true,
    );
  // Saudi Arabia / UAE / Pakistan (Zambeel, docs/SA-AE.md, docs/PK.md): instant, no CJ stock check.
  if (["SA", "AE", "PK"].includes(String(form.get("market"))))
    back(
      form,
      `${r.data!.count} products are live. chambelli.com shows them within about 30 minutes. Ones Zambeel has run out of stay waiting.`,
      true,
    );
  back(
    form,
    `Approving ${r.data!.count} products: pricing at 30% margin and checking CJ ${{ UK: "UK", DE: "Germany", MX: "Mexico", AU: "Australia", MY: "China (Malaysia)", ID: "China (Indonesia)", BR: "China (Brazil)" }[String(form.get("market"))] ?? "US"} warehouse stock (about 1 second each). Refresh to see them go live.`,
    true,
  );
}

export async function setActive(form: FormData) {
  const ids = form.getAll("productId").map(String).filter(Boolean);
  const active = form.get("active") === "true";
  if (!ids.length) back(form, "Tick at least one product first.", false);
  const r = await apiPost<{ updated: number }>(`/v1/admin/sites/${form.get("site")}/assignments`, {
    productIds: ids,
    active,
  });
  if (r.error) back(form, r.error, false);
  back(form, `${r.data!.updated} ${active ? "put back on" : "removed from"} the carousel.`, true);
}

/** Price hold (UK and Germany sites): accept or turn down new CJ prices on the ticked products. */
export async function decidePrices(form: FormData) {
  const ids = form.getAll("variantId").map(String).filter(Boolean);
  const accept = form.get("accept") === "true";
  if (!ids.length) back(form, "Tick at least one price change first.", false);
  const r = await apiPost<{ updated: number }>(`/v1/admin/sites/${form.get("site")}/prices`, {
    variantIds: ids,
    accept,
  });
  if (r.error) back(form, r.error, false);
  back(
    form,
    accept
      ? `${r.data!.updated} new prices are now live.`
      : `${r.data!.updated} kept at the current price. The same new price won't be offered again.`,
    true,
  );
}
