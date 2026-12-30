import { createHash } from "node:crypto";
import { db, Prisma, ProductStatus } from "@chambelli/database";

/**
 * Arabic and Urdu product names and descriptions (Dec 2026) for chambelli.com/sa and /ae (Arabic) and
 * /pk (Urdu). Each live product in those chapters is translated once with the cheapest Claude model
 * and kept in Product.translations ({ ar: { title, description, src } }); "src" is a hash of the English
 * text, so a product is translated again only when its English name or description changes.
 *
 * - Off until ANTHROPIC_API_KEY is set (Claude Console -> API keys). Model: TRANSLATE_MODEL
 *   (default claude-haiku-5-5).
 * - Spend cap: TRANSLATE_DAILY_CAP_USD (default 0.10) per UTC day, worked out from the token counts Claude
 *   returns and the prices TRANSLATE_PRICE_IN / TRANSLATE_PRICE_OUT (US$ per million tokens, defaults
 *   0.10 and 0.50, Claude Haiku 5.5 for prompts under 100K tokens). Each run is a "TRANSLATE" sync job
 *   with its cost in details; the day's jobs are added up before every request.
 * - Runs after the Zambeel sync (05:15 UTC) and at start-up. Shoppers see English until a product's
 *   Arabic/Urdu text exists.
 * Help: docs/ARABIC-URDU.md · https://docs.claude.com/en/api/messages · https://docs.claude.com/en/docs/about-claude/pricing
 */

export type Lang = "ar" | "ur";
/** Which language each chapter's shoppers read (the same map as apps/api/src/translations.ts). */
export const MARKET_LANG: Readonly<Record<string, Lang>> = { SA: "ar", AE: "ar", PK: "ur" };

const LANG_NAME: Record<Lang, string> = {
  ar: "Modern Standard Arabic, for online shoppers in Saudi Arabia and the United Arab Emirates",
  ur: "Urdu (in Urdu script), for online shoppers in Pakistan",
};
/** Products per Claude request. */
const BATCH = 8;
/** Longest English description sent (characters); longer ones are cut at a sentence. */
const MAX_DESC = 2500;
const MAX_OUTPUT_TOKENS = 8000;
const API_URL = "https://api.anthropic.com/v1/messages";

export interface TranslateSettings {
  apiKey: string;
  model: string;
  capUsd: number;
  priceIn: number;
  priceOut: number;
}

export function translateSettings(
  env: Record<string, string | undefined> = process.env,
): TranslateSettings | null {
  const apiKey = (env.ANTHROPIC_API_KEY ?? "").trim();
  if (!apiKey) return null;
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return v !== undefined && v !== "" && Number.isFinite(n) && n >= 0 ? n : d;
  };
  return {
    apiKey,
    model: (env.TRANSLATE_MODEL ?? "").trim() || "claude-haiku-5-5",
    capUsd: num(env.TRANSLATE_DAILY_CAP_USD, 0.1), // Dec 30 2026 Claude credit split: US$0.10 a day (was US$1)
    priceIn: num(env.TRANSLATE_PRICE_IN, 0.1),
    priceOut: num(env.TRANSLATE_PRICE_OUT, 0.5),
  };
}

/** Hash of the English text a translation was made from. */
export function sourceHash(title: string, description: string | null): string {
  return createHash("sha1")
    .update(`${title}\n${description ?? ""}`)
    .digest("hex")
    .slice(0, 16);
}

/** The English description sent for translation: tidy, and cut at a sentence after MAX_DESC characters. */
export function descriptionForPrompt(d: string | null): string {
  const t = String(d ?? "")
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (t.length <= MAX_DESC) return t;
  const cut = t.slice(0, MAX_DESC);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\n"));
  return (end > MAX_DESC / 2 ? cut.slice(0, end + 1) : cut).trim();
}

export interface Item {
  id: string;
  title: string;
  description: string;
}

export function buildPrompt(lang: Lang, items: Item[]) {
  const system =
    `You translate product names and descriptions for an online shop into ${LANG_NAME[lang]}. ` +
    "Write natural, simple shop language a shopper would expect. Rules: " +
    "1) The name: a short, clear product name of at most 70 characters; keep brand names, model numbers, sizes and units as they are (in Latin letters); drop supplier notes, SKU codes and keyword stuffing. " +
    "2) The description: translate faithfully, keep the line breaks and lists, keep numbers and units, add nothing that is not in the English, and leave out supplier or shipping notes meant for sellers. " +
    "3) An empty description stays empty. " +
    'Answer with JSON only, no other text: {"items":[{"id":"...","title":"...","description":"..."}]} with one entry per product, same ids.';
  const user = JSON.stringify({ items });
  return { system, user };
}

/** Reads Claude's answer; returns translations by product id (entries without a name are skipped). */
export function parseAnswer(
  text: string,
  ids: string[],
): Map<string, { title: string; description: string }> {
  const out = new Map<string, { title: string; description: string }>();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return out;
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return out;
  }
  const items = (data as { items?: unknown })?.items;
  if (!Array.isArray(items)) return out;
  for (const it of items) {
    const id = typeof it?.id === "string" ? it.id : "";
    const title = typeof it?.title === "string" ? it.title.trim() : "";
    const description = typeof it?.description === "string" ? it.description.trim() : "";
    if (ids.includes(id) && title) out.set(id, { title: title.slice(0, 200), description });
  }
  return out;
}

/** Cost in US$ of one request from the token counts Claude reports. */
export function costOf(
  usage: { input_tokens?: number; output_tokens?: number } | undefined,
  s: TranslateSettings,
) {
  const i = Number(usage?.input_tokens ?? 0);
  const o = Number(usage?.output_tokens ?? 0);
  return (i * s.priceIn + o * s.priceOut) / 1_000_000;
}

/** Worst case for one request: the prompt (about 4 characters a token) and the most it may write. */
export function maxCostOf(promptChars: number, s: TranslateSettings) {
  return (Math.ceil(promptChars / 3) * s.priceIn + MAX_OUTPUT_TOKENS * s.priceOut) / 1_000_000;
}

type Fetch = typeof fetch;

async function askClaude(s: TranslateSettings, lang: Lang, items: Item[], fetcher: Fetch) {
  const { system, user } = buildPrompt(lang, items);
  const r = await fetcher(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": s.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: s.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system,
      messages: [{ role: "user", content: user }],
    }),
  });
  const body = (await r.json().catch(() => ({}))) as {
    content?: Array<{ type: string; text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number };
    error?: { message?: string };
  };
  if (!r.ok) throw new Error(`Claude HTTP ${r.status}: ${body.error?.message ?? "no details"}`);
  const text = (body.content ?? []).map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("");
  return { text, usage: body.usage, promptChars: system.length + user.length };
}

/** US$ spent on translations today (UTC), from today's TRANSLATE jobs. */
async function spentToday(now: Date): Promise<number> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const jobs = await db.syncJob.findMany({
    where: { type: "TRANSLATE", startedAt: { gte: day } },
    select: { details: true },
  });
  return jobs.reduce(
    (sum, j) => sum + Number((j.details as { costUsd?: number } | null)?.costUsd ?? 0),
    0,
  );
}

let running = false;

/**
 * Translate every live Saudi, UAE and Pakistan product that has no translation yet (or whose English
 * changed), until the day's spend cap. Returns what it did, for the log and tests.
 */
export async function translateProducts(
  env: Record<string, string | undefined> = process.env,
  fetcher: Fetch = fetch,
  now: () => Date = () => new Date(),
) {
  const s = translateSettings(env);
  if (!s) return { skipped: "no ANTHROPIC_API_KEY" as const };
  if (running) return { skipped: "already running" as const };
  running = true;
  const job = await db.syncJob.create({ data: { type: "TRANSLATE", status: "RUNNING" } });
  let costUsd = 0;
  let done = 0;
  let failures = 0;
  let stoppedByCap = false;
  try {
    const before = await spentToday(now());
    const products = await db.product.findMany({
      where: {
        status: ProductStatus.ACTIVE,
        assignments: {
          some: {
            active: true,
            website: { active: true, market: { in: Object.keys(MARKET_LANG) } },
          },
        },
      },
      select: {
        id: true,
        title: true,
        description: true,
        translations: true,
        assignments: { where: { active: true }, select: { website: { select: { market: true } } } },
      },
      orderBy: { createdAt: "asc" },
    });
    // What each product still needs: one entry per (product, language).
    const todo: Record<Lang, Array<Item & { src: string; prev: Record<string, unknown> }>> = {
      ar: [],
      ur: [],
    };
    for (const p of products) {
      const prev = (
        p.translations && typeof p.translations === "object" ? p.translations : {}
      ) as Record<string, { src?: string } | undefined>;
      const src = sourceHash(p.title, p.description);
      const langs = new Set(
        p.assignments.map((a) => MARKET_LANG[a.website.market]).filter(Boolean) as Lang[],
      );
      for (const lang of langs)
        if (prev[lang]?.src !== src)
          todo[lang].push({
            id: p.id,
            title: p.title,
            description: descriptionForPrompt(p.description),
            src,
            prev,
          });
    }

    for (const lang of ["ar", "ur"] as Lang[]) {
      const list = todo[lang];
      for (let i = 0; i < list.length && !stoppedByCap; i += BATCH) {
        const batch = list.slice(i, i + BATCH);
        const items = batch.map(({ id, title, description }) => ({ id, title, description }));
        const promptChars =
          buildPrompt(lang, items).system.length + JSON.stringify({ items }).length;
        if (before + costUsd + maxCostOf(promptChars, s) > s.capUsd) {
          stoppedByCap = true;
          break;
        }
        try {
          const ans = await askClaude(s, lang, items, fetcher);
          costUsd += costOf(ans.usage, s);
          const got = parseAnswer(
            ans.text,
            items.map((x) => x.id),
          );
          for (const b of batch) {
            const t = got.get(b.id);
            if (!t) {
              failures++;
              continue;
            }
            // Re-read so two languages written in one run don't overwrite each other.
            const cur = await db.product.findUnique({
              where: { id: b.id },
              select: { translations: true },
            });
            const base = (
              cur?.translations && typeof cur.translations === "object" ? cur.translations : {}
            ) as Record<string, unknown>;
            await db.product.update({
              where: { id: b.id },
              data: {
                translations: {
                  ...base,
                  [lang]: { title: t.title, description: t.description, src: b.src },
                } as Prisma.InputJsonValue,
              },
            });
            done++;
          }
        } catch (e) {
          failures += batch.length;
          console.warn(`Translate (${lang}) failed:`, e instanceof Error ? e.message : e);
        }
      }
    }
    const left = todo.ar.length + todo.ur.length - done;
    console.log(
      `Translations: ${done} done, ${failures} failed, ${Math.max(0, left)} left, US$${costUsd.toFixed(4)} spent` +
        (stoppedByCap ? ` (daily cap US$${s.capUsd} reached, rest tomorrow)` : ""),
    );
    await db.syncJob.update({
      where: { id: job.id },
      data: {
        status: failures ? "COMPLETED_WITH_ERRORS" : "COMPLETED",
        processed: done,
        failures,
        details: { costUsd, stoppedByCap, left: Math.max(0, left), model: s.model },
        completedAt: new Date(),
      },
    });
    return { done, failures, costUsd, stoppedByCap, left: Math.max(0, left) };
  } catch (e) {
    await db.syncJob
      .update({
        where: { id: job.id },
        data: {
          status: "FAILED",
          details: { costUsd, message: e instanceof Error ? e.message : String(e) },
          completedAt: new Date(),
        },
      })
      .catch(() => {});
    throw e;
  } finally {
    running = false;
  }
}
