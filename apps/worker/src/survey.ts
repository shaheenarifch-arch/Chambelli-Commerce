import { db } from "@chambelli/database";
import type { CJConnector } from "@chambelli/cj";

/**
 * CJ warehouse survey (Shaheen, Dec 2026: "Chambelli in every country where CJ has stock").
 * Asks CJ how many products have stock in each candidate warehouse country, and saves the
 * result as a sync job (type CJ_WAREHOUSE_SURVEY) that the hub dashboard shows. Countries with
 * real stock are the ones that can get their own Chambelli chapter.
 * One CJ request per country, about a minute in all; runs at the start of the daily sync at
 * most once a week, so it never overlaps other CJ calls. Help: docs/COUNTRIES.md
 */

export const SURVEY_TYPE = "CJ_WAREHOUSE_SURVEY";
const WEEK_MS = 7 * 24 * 3600 * 1000;

/** Countries checked (two-letter warehouse codes). CN is CJ's main hub, shown for scale. */
export const SURVEY_COUNTRIES: Record<string, string> = {
  US: "United States",
  CA: "Canada",
  MX: "Mexico",
  BR: "Brazil",
  CL: "Chile",
  CO: "Colombia",
  AR: "Argentina",
  GB: "United Kingdom",
  DE: "Germany",
  FR: "France",
  IT: "Italy",
  ES: "Spain",
  PL: "Poland",
  CZ: "Czechia",
  NL: "Netherlands",
  BE: "Belgium",
  PT: "Portugal",
  AT: "Austria",
  SE: "Sweden",
  DK: "Denmark",
  FI: "Finland",
  IE: "Ireland",
  HU: "Hungary",
  RO: "Romania",
  TR: "Türkiye",
  SA: "Saudi Arabia",
  AE: "United Arab Emirates",
  IL: "Israel",
  ZA: "South Africa",
  AU: "Australia",
  NZ: "New Zealand",
  JP: "Japan",
  KR: "South Korea",
  TH: "Thailand",
  ID: "Indonesia",
  MY: "Malaysia",
  PH: "Philippines",
  VN: "Vietnam",
  SG: "Singapore",
  IN: "India",
  PK: "Pakistan",
  CN: "China",
};

/** Chambelli chapters that already sell from a country's warehouse. */
export const CHAPTERS: Record<string, string> = {
  US: "chambelli.com/us",
  GB: "chambelli.com/uk",
  DE: "chambelli.com/eu",
  CA: "chambelli.com/ca",
  MX: "chambelli.com/mx",
  AU: "chambelli.com/au",
};

export interface SurveyRow {
  code: string;
  name: string;
  /** Products with at least 1 in stock there; null when CJ's answer failed. */
  products: number | null;
  chapter: string | null;
}

type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** True when no survey has run in the last week. */
export async function surveyDue(now = Date.now()): Promise<boolean> {
  const last = await db.syncJob.findFirst({
    where: { type: SURVEY_TYPE, status: { in: ["COMPLETED", "COMPLETED_WITH_ERRORS"] } },
    orderBy: { startedAt: "desc" },
  });
  return !last || now - last.startedAt.getTime() >= WEEK_MS;
}

export async function surveyWarehouses(cj: CJConnector, sleep: Sleep = realSleep) {
  const job = await db.syncJob.create({ data: { type: SURVEY_TYPE, status: "RUNNING" } });
  const rows: SurveyRow[] = [];
  let failures = 0;
  for (const [i, [code, name]] of Object.entries(SURVEY_COUNTRIES).entries()) {
    if (i > 0) await sleep(1100); // CJ allows one request per second
    let products: number | null = null;
    try {
      products = await cj.countProducts(code, 1);
    } catch (e) {
      failures++;
      console.warn(`CJ survey ${code} failed:`, e instanceof Error ? e.message : e);
    }
    rows.push({ code, name, products, chapter: CHAPTERS[code] ?? null });
  }
  // Most stock first; failed answers last.
  rows.sort((a, b) => (b.products ?? -1) - (a.products ?? -1));
  await db.syncJob.update({
    where: { id: job.id },
    data: {
      status: failures ? "COMPLETED_WITH_ERRORS" : "COMPLETED",
      processed: rows.length,
      failures,
      details: { countries: rows } as never,
      completedAt: new Date(),
    },
  });
  const withStock = rows.filter((r) => (r.products ?? 0) > 0);
  console.log(
    `CJ warehouse survey: ${withStock.length} of ${rows.length} countries have stock: ` +
      withStock.map((r) => `${r.code} ${r.products}`).join(", "),
  );
  return rows;
}
