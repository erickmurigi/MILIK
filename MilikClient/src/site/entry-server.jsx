/* eslint-disable react-refresh/only-export-components -- build-time renderer for scripts/prerenderSite.mjs, never hot-reloaded */
// Build-time renderer for the public website (used only by scripts/prerenderSite.mjs, never shipped to
// browsers). Each public page is rendered to finished HTML so search engines and link previews read the
// real content without running JavaScript; the app then takes over in the browser as before.
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { Route, Routes } from "react-router-dom";
import Home from "./pages/Home";
import Pricing from "./pages/Pricing";
import Contact from "./pages/Contact";
import Product from "./pages/Product";
import Solution from "./pages/Solution";
import ThankYou from "./pages/ThankYou";
import BlogIndex from "./pages/Blog";
import BlogPost from "./pages/BlogPost";
import { APPS, SOLUTIONS } from "./config";
import { POSTS } from "./blog/posts";

export { wireDemoForm } from "./wireDemoForm";
export { startTracking } from "./tracking";
export { TRACKING } from "./config";

// Every public page, with its sitemap weight. Product, solution and article pages come from the same
// lists the site itself links to, so a new one is prerendered and added to the sitemap automatically.
export const PAGES = [
  { path: "/", priority: "1.0", changefreq: "weekly" },
  ...APPS.map((a) => ({ path: `/products/${a.slug}`, priority: "0.9", changefreq: "monthly" })),
  ...SOLUTIONS.map((s) => ({ path: `/solutions/${s.slug}`, priority: "0.8", changefreq: "monthly" })),
  { path: "/pricing", priority: "0.8", changefreq: "monthly" },
  { path: "/guides", priority: "0.8", changefreq: "weekly" },
  ...POSTS.map((p) => ({ path: `/guides/${p.slug}`, priority: "0.7", changefreq: "monthly", lastmod: p.updated })),
  { path: "/contact", priority: "0.7", changefreq: "yearly" },
  // after the demo form: built like the rest, but kept out of the sitemap and out of Google
  { path: "/thank-you", noindex: true },
];

export function render(url) {
  globalThis.__MILIK_HEAD__ = {};
  const html = renderToString(
    <StaticRouter location={url}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/pricing" element={<Pricing />} />
        <Route path="/contact" element={<Contact />} />
        <Route path="/thank-you" element={<ThankYou />} />
        <Route path="/products/:slug" element={<Product />} />
        <Route path="/solutions/:slug" element={<Solution />} />
        <Route path="/guides" element={<BlogIndex />} />
        <Route path="/guides/:slug" element={<BlogPost />} />
      </Routes>
    </StaticRouter>
  );
  const head = globalThis.__MILIK_HEAD__;
  delete globalThis.__MILIK_HEAD__;
  return { html, head };
}
