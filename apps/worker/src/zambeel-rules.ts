/**
 * Zambeel catalog rules for the Saudi Arabia, UAE and Pakistan chapters, kept free of database and network
 * access so they are unit tested: which Zambeel products Chambelli takes, which department source
 * each one goes to, and how a Zambeel variant becomes a Chambelli variant. Help: docs/SA-AE.md
 */
import type { GulfChapter } from "@chambelli/pricing";

/** One product from Zambeel's public catalog (Shopify products.json at its catalog store). */
export interface ZambeelProduct {
  id: number;
  title: string;
  handle: string;
  body_html?: string | null;
  product_type?: string | null;
  tags?: string[];
  options?: Array<{ name: string; position: number; values: string[] }>;
  images?: Array<{ src: string }>;
  variants: ZambeelVariant[];
}

export interface ZambeelVariant {
  id: number;
  title?: string;
  /** Country Zambeel sells it in: "UAE", "KSA", "PAK", "QTR", ... (its first option). */
  option1: string | null;
  option2?: string | null;
  option3?: string | null;
  /** Zambeel's SKU for that country (what its order file needs). */
  sku: string | null;
  /** Zambeel price in that country's currency, e.g. "15.00" (AED). "0.00" means price on request. */
  price: string;
  available: boolean;
  featured_image?: { src: string } | null;
}

export interface ZambeelSite {
  slug: string;
  name: string;
  domain: string;
  market: string;
  productTypes: string[];
}

export interface ZambeelMap {
  productsPerSite: number;
  blockedTypes: string[];
  blockedWords: string[];
  blockedBrands: string[];
  sites: ZambeelSite[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = new Map<string, RegExp>();
/** True when the text has the word or phrase as whole words, any case ("cure" ≠ "secure"). */
export function hasWord(text: string, word: string): boolean {
  let re = wordRe.get(word);
  if (!re) {
    re = new RegExp(
      `(^|[^\\p{L}\\p{N}])${escapeRe(word.trim()).replace(/\s+/g, "\\s+")}($|[^\\p{L}\\p{N}])`,
      "iu",
    );
    wordRe.set(word, re);
  }
  return re.test(text);
}

/**
 * Why a Zambeel product is kept off the Zambeel chapters, or null when it may be sold: ships from
 * China, only for Zambeel Gold members (tagged "gold"/"private"; its order would be refused on
 * the free plan), a blocked type (supplements), a health claim or other blocked word, or a luxury
 * brand Zambeel's price makes a likely fake (a AED 60 "Patek Philippe").
 */
export function zambeelBlockReason(
  p: Pick<ZambeelProduct, "title" | "product_type" | "tags">,
  map: Pick<ZambeelMap, "blockedTypes" | "blockedWords" | "blockedBrands">,
  allowChina = false,
  allowGold = false,
): string | null {
  const tags = (p.tags ?? []).map((t) => t.trim().toLowerCase());
  if (!allowChina && tags.includes("china")) return "ships from China";
  if (!allowGold && (tags.includes("gold") || tags.includes("private")))
    return "Zambeel Gold members only";
  const type = (p.product_type ?? "").toLowerCase();
  if (map.blockedTypes.some((t) => type.includes(t.toLowerCase())))
    return `type "${p.product_type}"`;
  for (const w of map.blockedWords) if (hasWord(p.title, w)) return `word "${w}"`;
  for (const b of map.blockedBrands) if (hasWord(p.title, b)) return `brand "${b}"`;
  return null;
}

/** The department source a product goes to in this market, by Zambeel's product type. */
export function zambeelSiteFor(
  productType: string | null | undefined,
  market: string,
  sites: ZambeelSite[],
): ZambeelSite | null {
  const type = (productType ?? "").toLowerCase();
  if (!type) return null;
  return (
    sites.find(
      (s) => s.market === market && s.productTypes.some((t) => type.includes(t.toLowerCase())),
    ) ?? null
  );
}

/** Zambeel's option names without its wording: "Variant for Color" → "Color". */
export function zambeelOptionNames(p: Pick<ZambeelProduct, "options">): string[] {
  return (p.options ?? [])
    .filter((o) => o.position > 1)
    .sort((a, b) => a.position - b.position)
    .map((o) => o.name.replace(/^variant\s+for\s+/i, "").trim() || "Option");
}

/** A Zambeel variant's own options, without the country ("UAE / Black" → ["Black"]). */
export function zambeelVariantOptions(v: ZambeelVariant): string[] {
  return [v.option2, v.option3]
    .map((x) => (x ?? "").trim())
    .filter((x) => x && x.toLowerCase() !== "default title");
}

/** This country's variants of a product, in Zambeel's order. */
export function countryVariants(p: ZambeelProduct, chapter: GulfChapter): ZambeelVariant[] {
  return p.variants.filter(
    (v) => (v.option1 ?? "").trim().toUpperCase() === chapter.zambeelCountry,
  );
}

/** A variant Chambelli can sell: in stock at Zambeel, a real price, and a SKU to order it by. */
export function sellable(v: ZambeelVariant): boolean {
  return v.available && Number(v.price) > 0 && !!v.sku?.trim();
}

/** Product description as plain text (Zambeel sends HTML), at most 4,000 characters. */
export function plainDescription(html: string | null | undefined): string | null {
  const text = String(html ?? "")
    .replace(/<\s*(br|\/p|\/li|\/h\d|\/div)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return text ? text.slice(0, 4000) : null;
}
