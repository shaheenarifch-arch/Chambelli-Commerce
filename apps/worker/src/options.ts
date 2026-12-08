import { db, ProductStatus, SupplierType } from "@chambelli/database";
import type { CJConnector, CJOption } from "@chambelli/cj";
import {
  OPTION_MARKETS,
  optionLabel,
  holdPriceChange,
  type OptionMarket,
} from "@chambelli/pricing";

/**
 * Options sync (Shaheen, Dec 2026): every CJ colour/size becomes its own variant in every
 * Chambelli market (US, UK, Germany, Canada; new countries = a row in OPTION_MARKETS), with its
 * own CJ variant id, price and that market's warehouse stock.
 *
 * - Runs at the end of the daily CJ sync, for products live on at least one site.
 * - The old single "Ships from ..." variant is switched off once options exist, and stays as the
 *   other syncs' price reference. A product CJ sells in only one option keeps it as is.
 * - Prices use each market's own rule; UK/Germany price changes wait for your OK (price hold).
 * - CJ allows one request per second, so each run stops at OPTIONS_MAX_CJ_CALLS (default 3000,
 *   about 55 minutes) and the rest carry on at the next run, oldest first.
 * Help: docs/VARIANTS.md
 */

const DELAY_MS = 1100;
/** Products with more CJ options than this are left as one variant (too big to show well). */
export const MAX_OPTIONS = 40;
/** Single-option products are re-checked weekly; products with options every run. */
const RECHECK_MS = 7 * 24 * 3600 * 1000;

type Env = Record<string, string | undefined>;
type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export interface OptionsResult {
  checked: number;
  withOptions: number;
  single: number;
  skippedBudget: number;
  failed: number;
}

export async function syncOptions(
  cj: CJConnector,
  env: Env = process.env,
  sleep: Sleep = realSleep,
): Promise<OptionsResult> {
  const budget = Math.max(10, Number(env.OPTIONS_MAX_CJ_CALLS ?? 3000) || 3000);
  const markets = OPTION_MARKETS.filter((m) => m.price(10, env) !== null);
  const result: OptionsResult = {
    checked: 0,
    withOptions: 0,
    single: 0,
    skippedBudget: 0,
    failed: 0,
  };
  if (!markets.length) {
    console.log("Options sync skipped: no market has its pricing settings yet");
    return result;
  }
  const products = await db.product.findMany({
    where: {
      supplierType: SupplierType.CJ,
      status: { not: ProductStatus.DRAFT },
      assignments: { some: { active: true } },
    },
    include: { variants: true, supplierProducts: { take: 1 } },
    orderBy: [{ variantsSyncedAt: { sort: "asc", nulls: "first" } }],
  });

  let calls = 0;
  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (calls++ > 0) await sleep(DELAY_MS);
    return fn();
  };
  const now = Date.now();

  for (const p of products) {
    const pid = p.supplierProducts[0]?.supplierProductId;
    if (!pid) continue;
    const fresh = p.variantsSyncedAt && now - p.variantsSyncedAt.getTime() < RECHECK_MS;
    if (!p.hasOptions && fresh) continue;
    // Markets this product is sold in: it has that market's single variant.
    const live = markets
      .map((m) => ({ m, base: p.variants.find((v) => v.sku === `${p.sku}-${m.code}`) }))
      .filter((x): x is { m: OptionMarket; base: (typeof p.variants)[number] } => !!x.base);
    if (!live.length) continue;
    // Worst case for this product: names + variants + stock + one stock call per option.
    if (calls + 3 > budget) {
      result.skippedBudget++;
      continue;
    }
    result.checked++;
    try {
      const names = p.hasOptions
        ? p.optionNames
        : ((await call(() => cj.productByPid(pid)))?.optionNames ?? []);
      const options = await call(() => cj.variantsByPid(pid, Math.max(1, names.length)));

      if (options.length < 2 || options.length > MAX_OPTIONS) {
        await keepSingle(p, options);
        result.single++;
        continue;
      }

      // Stock per option per warehouse country. CJ's per-variant list often misses a country
      // the product has stock in (mostly the US), so those are asked per SKU.
      const inv = await call(() => cj.inventoryByPid(pid));
      const need = live.some(({ m }) =>
        options.some(
          (o) => inv.byVid[o.vid]?.[m.country] === undefined && (inv.totals[m.country] ?? 0) > 0,
        ),
      );
      const bySku = new Map<string, Record<string, number>>();
      if (need) {
        const missing = options.filter((o) =>
          live.some(
            ({ m }) =>
              inv.byVid[o.vid]?.[m.country] === undefined && (inv.totals[m.country] ?? 0) > 0,
          ),
        );
        if (calls + missing.length > budget) {
          result.skippedBudget++;
          result.checked--;
          continue;
        }
        for (const o of missing) bySku.set(o.sku, await call(() => cj.stockBySku(o.sku)));
      }
      const stockOf = (o: CJOption, country: string) => {
        const v = inv.byVid[o.vid]?.[country];
        if (v !== undefined) return v;
        if (!((inv.totals[country] ?? 0) > 0)) return 0;
        return bySku.get(o.sku)?.[country] ?? 0;
      };

      let anyStock = false;
      for (const { m, base } of live) {
        const skus: string[] = [];
        for (const [i, o] of options.entries()) {
          const priced = m.price(o.cost, env);
          const sku = `${o.sku}-${m.code}`;
          if (!priced) continue;
          skus.push(sku);
          const existing = p.variants.find((v) => v.sku === sku);
          const quantity = Math.max(0, stockOf(o, m.country) - (existing?.safetyBuffer ?? 0));
          if (quantity > 0) anyStock = true;
          const basePrice = Number(base.price);
          const cmp = base.compareAtPrice ? Number(base.compareAtPrice) : 0;
          const compareAtPrice =
            cmp > basePrice && basePrice > 0
              ? Math.round(priced.price * (cmp / basePrice) * 100) / 100
              : null;
          const values = {
            name: optionLabel(o.values),
            cost: priced.cost,
            shippingCost: priced.shipping,
            compareAtPrice,
            currency: m.currency,
            warehouse: base.warehouse ?? m.country,
            quantity,
            cjVid: o.vid,
            cjSku: o.sku,
            options: o.values,
            imageUrl: o.image,
            position: i,
            active: true,
          };
          if (!existing) {
            await db.productVariant.create({
              data: { ...values, productId: p.id, sku, price: priced.price },
            });
          } else if (m.holdPrices) {
            // Same price hold as the UK/Germany syncs: the live price only changes on your OK.
            const hold = holdPriceChange(
              Number(existing.price),
              priced.price,
              existing.declinedPrice === null ? null : Number(existing.declinedPrice),
            );
            const same =
              existing.pendingPrice !== null &&
              hold.pendingPrice !== null &&
              Math.abs(Number(existing.pendingPrice) - hold.pendingPrice) < 0.005;
            await db.productVariant.update({
              where: { id: existing.id },
              data: {
                ...values,
                pendingPrice: hold.pendingPrice,
                pendingPriceAt:
                  hold.pendingPrice === null ? null : same ? existing.pendingPriceAt : new Date(),
              },
            });
          } else {
            await db.productVariant.update({
              where: { id: existing.id },
              data: { ...values, price: priced.price },
            });
          }
        }
        // Options CJ no longer sells, and the old single variant, are switched off.
        const off = p.variants
          .filter(
            (v) =>
              v.active &&
              v.currency === m.currency &&
              (v.id === base.id ||
                (v.cjVid !== null && v.sku.endsWith(`-${m.code}`) && !skus.includes(v.sku))),
          )
          .map((v) => v.id);
        if (off.length)
          await db.productVariant.updateMany({
            where: { id: { in: off } },
            data: { active: false },
          });
      }
      // Markets without option pricing keep their single variant; it still counts for stock.
      const liveCurrencies = new Set(live.map(({ m }) => m.currency));
      if (!anyStock)
        anyStock = p.variants.some(
          (v) => v.active && v.cjVid === null && !liveCurrencies.has(v.currency) && v.quantity > 0,
        );
      await db.product.update({
        where: { id: p.id },
        data: {
          hasOptions: true,
          optionNames: names,
          variantsSyncedAt: new Date(),
          status: anyStock ? ProductStatus.ACTIVE : ProductStatus.OUT_OF_STOCK,
        },
      });
      result.withOptions++;
    } catch (e) {
      result.failed++;
      console.warn(`Options for ${p.sku} not updated:`, e instanceof Error ? e.message : e);
    }
  }
  console.log(
    `Options sync: ${result.checked} checked, ${result.withOptions} with colours/sizes, ` +
      `${result.single} single-option, ${result.failed} failed` +
      (result.skippedBudget
        ? `, ${result.skippedBudget} left for the next run (CJ call limit)`
        : ""),
  );
  return result;
}

/**
 * A product CJ sells in one option (or too many to show): keeps its single variant. If it had
 * options before, they are switched off and the single variant comes back.
 */
async function keepSingle(
  p: {
    id: string;
    sku: string;
    hasOptions: boolean;
    variants: Array<{ id: string; sku: string; cjVid: string | null }>;
  },
  options: CJOption[],
) {
  const only = options.length === 1 ? options[0]! : null;
  const bases = p.variants.filter((v) => v.cjVid === null);
  if (p.hasOptions) {
    const optionIds = p.variants.filter((v) => v.cjVid !== null).map((v) => v.id);
    if (optionIds.length)
      await db.productVariant.updateMany({
        where: { id: { in: optionIds } },
        data: { active: false },
      });
    const baseIds = bases.filter((v) => /-(US|UK|DE|CA|MX|AU)$/.test(v.sku)).map((v) => v.id);
    if (baseIds.length)
      await db.productVariant.updateMany({
        where: { id: { in: baseIds } },
        data: { active: true },
      });
  }
  // The one CJ variant is what a CJ order needs, so remember it on the single variants.
  if (only && bases.length)
    await db.productVariant.updateMany({
      where: { id: { in: bases.map((v) => v.id) } },
      data: { cjVid: null, cjSku: only.sku },
    });
  await db.product.update({
    where: { id: p.id },
    data: { hasOptions: false, variantsSyncedAt: new Date() },
  });
}
