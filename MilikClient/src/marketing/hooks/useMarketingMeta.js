import { useEffect } from "react";
import { setTitle, setDesc, setCanonical, setOg, setTw } from "../../utils/pageMeta";

/** Sets document title, meta description, canonical URL and OG/Twitter
 * title+description for the current route. Marketing pages are rendered
 * client-side only (no per-route SSR), so this keeps each page's head tags
 * accurate for anyone who inspects/shares the page, without adding a
 * react-helmet-style dependency. */
export default function useMarketingMeta({ title, description, path }) {
  // At build time (scripts/prerenderSite.mjs renders each public page to HTML) effects never run,
  // so the page's head is handed to the prerender script instead.
  if (typeof document === "undefined" && globalThis.__MILIK_HEAD__) {
    Object.assign(globalThis.__MILIK_HEAD__, { title: `${title} | Milik`, description, path });
  }
  useEffect(() => {
    const fullTitle = `${title} | Milik`;
    setTitle(fullTitle);
    if (description) setDesc(description);
    if (path) setCanonical(`https://milikproperty.com${path}`);
    setOg("og:title", fullTitle);
    if (description) setOg("og:description", description);
    if (path) setOg("og:url", `https://milikproperty.com${path}`);
    setTw("twitter:title", fullTitle);
    if (description) setTw("twitter:description", description);
  }, [title, description, path]);
}
