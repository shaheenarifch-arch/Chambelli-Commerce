import type { MetadataRoute } from "next";

/**
 * Public robots.txt. Product pages (/{market}/p/...) stay crawlable; the signed-in
 * dashboard and its sign-in pages are kept out of search. Without this file the
 * address redirected to /login, so crawlers got an HTML page instead of rules.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/$",
        "/login",
        "/logout",
        "/amazon",
        "/carousels",
        "/orders",
        "/sale",
        "/*/checkout/",
      ],
    },
  };
}
