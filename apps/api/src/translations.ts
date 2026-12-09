/**
 * Arabic and Urdu product names and descriptions (Dec 2026). The worker writes them once per product
 * (apps/worker/src/translate.ts, Product.translations); the catalog and product page read them here.
 * Saudi Arabia and the UAE shop in Arabic, Pakistan in Urdu. Help: docs/ARABIC-URDU.md
 */
export type ProductLang = "ar" | "ur";

/** The language each chapter's shoppers can switch to on chambelli.com (and the product page). */
export const MARKET_LANG: Readonly<Record<string, ProductLang>> = { SA: "ar", AE: "ar", PK: "ur" };

export interface ProductText {
  title?: string;
  description?: string;
  /** Hash of the English text this was made from. */
  src?: string;
}

/** The product's text in `lang` ("ar" or "ur"), or null when it has none yet (show English then). */
export function translated(translations: unknown, lang: string | undefined): ProductText | null {
  if (lang !== "ar" && lang !== "ur") return null;
  if (!translations || typeof translations !== "object") return null;
  const t = (translations as Record<string, ProductText | undefined>)[lang];
  return t && typeof t.title === "string" && t.title.trim() ? t : null;
}
