import type { CatalogProduct } from "./catalog.js";

/**
 * "You may also like" on the product page (Shaheen, Dec 2026: the old row showed the whole
 * site's carousel, e.g. beanies and tents under Islamic wall art). Now only products from the
 * same chambelli.com department, most alike first by the words in their titles. Pure, so it is
 * unit tested. Help: docs/CHAMBELLI-COM.md ("You may also like").
 */

const STOP = new Set(
  (
    "a an and the for with of to in on by from at as or is it its this that new style women womens " +
    "men mens kids pc pcs piece pieces set 1 2 3 4 5 6 size sizes color colour colors one two " +
    "fashion fashionable perfect gift gifts home use high quality hot sale"
  ).split(" "),
);

/** The meaningful words of a title: lower case, plural "s" dropped, short and filler words out. */
export function titleWords(title: string): Set<string> {
  const out = new Set<string>();
  for (const raw of title.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw) || /^\d+$/.test(raw)) continue;
    out.add(raw.length > 4 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw);
  }
  return out;
}

/** Up to `limit` products related to `slug`: same department, most shared title words first. */
export function relatedProducts(
  products: CatalogProduct[],
  slug: string,
  limit = 16,
): CatalogProduct[] {
  const self = products.find((p) => p.slug === slug);
  if (!self) return [];
  const mine = titleWords(self.title);
  const scored = products
    .filter((p) => p.slug !== slug && p.department === self.department)
    .map((p, i) => {
      let shared = 0;
      for (const w of titleWords(p.title)) if (mine.has(w)) shared++;
      return { p, shared, i };
    });
  // Most alike first; ties keep the catalog's own order (best sellers first).
  scored.sort((a, b) => b.shared - a.shared || a.i - b.i);
  return scored.slice(0, limit).map((s) => s.p);
}
