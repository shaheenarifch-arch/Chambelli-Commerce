import { db, Prisma, ProductStatus, SupplierType } from "@chambelli/database";
import type { CJConnector, SizeChart } from "@chambelli/cj";

/**
 * Size charts from CJ for products that come in several sizes/colours, so shoppers on
 * shopdress.us, chambelli.com and Amazon (Love and Care) can pick the right size.
 * CJ allows about one request per second, so each run checks at most SIZE_CHARTS_PER_RUN products
 * (default 200) and each product is re-checked every 14 days.
 * Help: docs/VARIANTS.md ("Size charts"), CJ API 1.13 Query Size Chart.
 */
const RECHECK_MS = 14 * 24 * 60 * 60 * 1000;
const realSleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function syncSizeCharts(
  cj: Pick<CJConnector, "sizeChart">,
  env: Record<string, string | undefined> = process.env,
  sleep: (ms: number) => Promise<unknown> = realSleep,
) {
  const limit = Math.max(1, Number(env.SIZE_CHARTS_PER_RUN ?? 200) || 200);
  const stale = new Date(Date.now() - RECHECK_MS);
  const products = await db.product.findMany({
    where: {
      supplierType: SupplierType.CJ,
      status: ProductStatus.ACTIVE,
      assignments: { some: { active: true } },
      OR: [{ sizeChartCheckedAt: null }, { sizeChartCheckedAt: { lt: stale } }],
    },
    select: {
      id: true,
      sku: true,
      supplierProducts: { where: { country: null }, take: 1, select: { supplierProductId: true } },
      _count: { select: { variants: { where: { active: true } } } },
    },
    orderBy: { sizeChartCheckedAt: { sort: "asc", nulls: "first" } },
    take: limit * 3,
  });
  // Only products with more than one size/colour can have a size chart worth showing.
  const todo = products
    .filter((p) => p.supplierProducts[0] && (p._count?.variants ?? 0) > 1)
    .slice(0, limit);
  let found = 0;
  let failed = 0;
  for (const p of todo) {
    try {
      await sleep(1100);
      const chart: SizeChart | null = await cj.sizeChart(p.supplierProducts[0].supplierProductId);
      await db.product.update({
        where: { id: p.id },
        data: {
          sizeChart: chart ? (chart as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          sizeChartCheckedAt: new Date(),
        },
      });
      if (chart) found++;
    } catch (e) {
      failed++;
      console.warn(`Size chart for ${p.sku} failed:`, e instanceof Error ? e.message : e);
    }
  }
  console.log(`Size charts: ${todo.length} checked, ${found} found, ${failed} failed`);
  return { checked: todo.length, found, failed };
}
