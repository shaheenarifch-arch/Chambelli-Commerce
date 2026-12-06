"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { apiPost } from "../../lib/api";

function back(msg: string, ok: boolean): never {
  revalidatePath("/sale");
  redirect(`/sale?${new URLSearchParams({ [ok ? "ok" : "err"]: msg })}`);
}

const HELP: Record<string, string> = {
  SALE_LIVE: "The sale is live. End it first if you want a fresh pick.",
  SALE_ENDED: "This sale has ended. Prices are back to normal.",
  SALE_NOT_LIVE: "The sale isn't running.",
  PICK_FIRST: "Press “Pick ~50 gifts” first.",
  NO_ITEMS_TICKED: "Tick at least one product before starting the sale.",
  NO_GIFTS_FOUND:
    "No gifts found: no live US products on shopdress.us or chambelli.com get cheaper at a 15% share.",
};

export async function pick() {
  const r = await apiPost<{ picked: number }>("/v1/admin/sale/pick");
  if (r.error) back(HELP[r.error] ?? r.error, false);
  back(`Picked ${r.data!.picked} gifts. Untick any you don't want, then press Start.`, true);
}

export async function setIncluded(form: FormData) {
  const ids = form.getAll("productId").map(String).filter(Boolean);
  const included = form.get("included") === "true";
  if (!ids.length) back("Tick at least one product first.", false);
  const r = await apiPost<{ updated: number }>("/v1/admin/sale/items", {
    productIds: ids,
    included,
  });
  if (r.error) back(HELP[r.error] ?? r.error, false);
  back(`${r.data!.updated} ${included ? "put back in" : "taken out of"} the sale.`, true);
}

export async function start() {
  const r = await apiPost<{ pricesChanged: number }>("/v1/admin/sale/start");
  if (r.error) back(HELP[r.error] ?? r.error, false);
  back(
    `Christmas sale is live: ${r.data!.pricesChanged} prices lowered on shopdress.us and chambelli.com/us.`,
    true,
  );
}

export async function end() {
  const r = await apiPost<{ pricesRestored: number }>("/v1/admin/sale/end");
  if (r.error) back(HELP[r.error] ?? r.error, false);
  back(`Sale ended: ${r.data!.pricesRestored} prices back to regular.`, true);
}
