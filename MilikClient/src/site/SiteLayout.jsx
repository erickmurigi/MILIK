import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import Header from "./Header";
import Footer from "./Footer";
import { JsonLd } from "./Blocks";
import { SITE_URL, PHONE_TEL, EMAIL, COMPANY } from "./config";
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
export default function SiteLayout({ children }) {
  const { pathname, hash } = useLocation();
  useEffect(() => {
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
      <JsonLd data={ORG_LD} />
    </div>
  );
}
