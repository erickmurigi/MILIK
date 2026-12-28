import { useEffect, useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";
import Header from "./Header";
import Footer from "./Footer";
import { JsonLd } from "./Blocks";
import { SITE_URL, PHONE_TEL, EMAIL, COMPANY, TRACKING, WHATSAPP_URL } from "./config";
import { startTracking } from "./tracking";
import "./site.css";

const ORG_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#org`,
      name: "Milik",
      legalName: COMPANY,
      url: SITE_URL,
      logo: `${SITE_URL}/milik-logo-trim.png`,
      slogan: "Own every part of your business.",
      contactPoint: { "@type": "ContactPoint", telephone: PHONE_TEL, email: EMAIL, contactType: "sales" },
    },
    { "@type": "WebSite", "@id": `${SITE_URL}/#site`, url: SITE_URL, name: "Milik", publisher: { "@id": `${SITE_URL}/#org` }, inLanguage: "en" },
  ],
};

// Shared chrome for every public website page. Scrolls to the top (or to a #section)
// on navigation, since the router keeps the previous scroll position.
// The finished HTML the build wrote for this page (scripts/prerenderSite.mjs) stays on screen until
// the live page has rendered, then is swapped out before the browser paints, so there's no blank flash.
// The reader may already have scrolled it, so the first scroll-to-top is skipped.
let keepScroll = typeof document !== "undefined" && Boolean(document.getElementById("prerender"));

export default function SiteLayout({ children }) {
  const { pathname, hash } = useLocation();
  useLayoutEffect(() => { document.getElementById("prerender")?.remove(); }, []);
  // The finished pages run this themselves; here for the same pages opened inside the app (and in dev).
  useEffect(() => { startTracking(TRACKING); }, []);
  useEffect(() => {
    if (keepScroll) { keepScroll = false; return; }
    if (hash) {
      const el = document.getElementById(hash.slice(1));
      if (el) { el.scrollIntoView(); return; }
    }
    window.scrollTo(0, 0);
  }, [pathname, hash]);

  return (
    <div className="mw">
      <a className="skip" href="#main">Skip to content</a>
      <Header />
      <main id="main">{children}</main>
      <Footer />
      {/* phones only (site.css): most ad visitors are on a phone, and many would rather WhatsApp than fill a form */}
      <a className="waFloat" href={WHATSAPP_URL} aria-label="Chat with Milik on WhatsApp">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M4 4h16v12H9l-5 4V4zm4 5v2h2V9H8zm3 0v2h2V9h-2zm3 0v2h2V9h-2z" /></svg>
        WhatsApp us
      </a>
      <JsonLd data={ORG_LD} />
    </div>
  );
}
