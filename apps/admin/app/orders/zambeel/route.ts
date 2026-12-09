import { apiFile } from "../../../lib/api";

/** Downloads the Zambeel order file through the dashboard (the admin key stays on the server). */
const MARKETS = new Set(["SA", "AE", "PK"]);

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const m = q.get("m") ?? "";
  if (!MARKETS.has(m)) return new Response("Not found", { status: 404 });
  // Only orders placed before the Orders page loaded, so the file matches "Mark as sent".
  const before = q.get("before") ?? "";
  const qs = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(before)
    ? `?before=${encodeURIComponent(before)}`
    : "";
  const r = await apiFile(`/v1/admin/zambeel/${m}/orders.csv${qs}`);
  if (!r.ok) return new Response("Could not build the file", { status: 502 });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(await r.text(), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="zambeel-orders-${m}-${day}.csv"`,
    },
  });
}
