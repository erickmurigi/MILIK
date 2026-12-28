// Website-only measurement. Plain browser code with nothing imported: the finished pages run it without the
// rest of Milik (scripts/prerenderSite.mjs copies this function into every page). It never runs in the app.
//
// 1. Always, with no cookies and nothing sent anywhere: remembers where the visitor first came from (ad tags,
//    the referring site, the first page) in this browser, so a demo request says which ad or search brought it.
// 2. Only after the visitor taps "Allow": loads the Google tag (Analytics + Ads) and the Meta pixel, so the ads
//    can count page visits and demo requests. Nothing from Google or Meta loads before that.
// 3. On the thank-you page, once per real request: tells Google Ads, Analytics and Meta "a demo was requested".
//
// cfg: { ga: "G-…", ads: "AW-…", adsLabel: "…", meta: "1234…" }. Any left empty is simply not used.
export function startTracking(cfg) {
  if (window.__milikTracking) return;
  window.__milikTracking = true;
  const SOURCE_KEY = "milik_visit_source";
  const CONSENT_KEY = "milik_consent";
  const LEAD_KEY = "milik_lead_sent";
  const get = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const set = (key, value) => { try { localStorage.setItem(key, value); } catch { /* storage blocked */ } };

  // 1. first visit wins for 90 days, but a click on an ad always replaces it
  const query = new URLSearchParams(location.search);
  const ad = {};
  ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid"].forEach((key) => {
    const value = query.get(key);
    if (value) ad[key] = value.slice(0, 120);
  });
  let saved = null;
  try { saved = JSON.parse(get(SOURCE_KEY) || "null"); } catch { saved = null; }
  if (saved && !(Date.now() - saved.at < 90 * 864e5)) saved = null;
  if (Object.keys(ad).length || !saved) {
    const referrer = document.referrer && document.referrer.indexOf(location.origin) !== 0 ? document.referrer.slice(0, 200) : "";
    set(SOURCE_KEY, JSON.stringify(Object.assign(ad, { referrer, landing: location.pathname, at: Date.now() })));
  }

  const google = [cfg.ga, cfg.ads].filter(Boolean);
  if (!google.length && !cfg.meta) return;
  const w = window;

  const addScript = (src) => {
    const s = document.createElement("script");
    s.async = true;
    s.src = src;
    document.head.appendChild(s);
  };

  let loaded = false;
  const load = () => {
    if (loaded) return;
    loaded = true;
    if (google.length) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function () { w.dataLayer.push(arguments); };
      w.gtag("js", new Date());
      google.forEach((id) => w.gtag("config", id));
      addScript("https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(google[0]));
    }
    if (cfg.meta) {
      const fbq = w.fbq = function () { fbq.callMethod ? fbq.callMethod.apply(fbq, arguments) : fbq.queue.push(arguments); };
      if (!w._fbq) w._fbq = fbq;
      fbq.push = fbq;
      fbq.loaded = true;
      fbq.version = "2.0";
      fbq.queue = [];
      addScript("https://connect.facebook.net/en_US/fbevents.js");
      fbq("init", cfg.meta);
      fbq("track", "PageView");
    }
  };

  // 3. the request is counted once, here, and only for a visitor who allowed it
  const countLead = () => {
    let pending = null;
    try { pending = sessionStorage.getItem(LEAD_KEY); } catch { pending = null; }
    if (!pending || get(CONSENT_KEY) !== "yes") return;
    try { sessionStorage.removeItem(LEAD_KEY); } catch { /* ignore */ }
    if (w.gtag) {
      if (cfg.ads && cfg.adsLabel) w.gtag("event", "conversion", { send_to: cfg.ads + "/" + cfg.adsLabel });
      if (cfg.ga) w.gtag("event", "generate_lead");
    }
    if (w.fbq) w.fbq("track", "Lead");
  };

  const choice = get(CONSENT_KEY);
  if (choice === "yes") { load(); countLead(); return; }
  if (choice === "no") return;

  // 2. the question, once: a thin bar at the bottom of the page
  const bar = document.createElement("div");
  bar.className = "mkConsent";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "Cookies");
  const text = document.createElement("p");
  text.textContent = "We use cookies to see which of our ads help people find Milik. ";
  const more = document.createElement("a");
  more.href = "/privacy-policy";
  more.textContent = "Privacy policy";
  text.appendChild(more);
  const no = document.createElement("button");
  no.type = "button";
  no.className = "mkNo";
  no.textContent = "No thanks";
  const yes = document.createElement("button");
  yes.type = "button";
  yes.className = "mkYes";
  yes.textContent = "Allow";
  const buttons = document.createElement("div");
  buttons.append(no, yes);
  bar.append(text, buttons);
  no.addEventListener("click", () => { set(CONSENT_KEY, "no"); bar.remove(); });
  yes.addEventListener("click", () => { set(CONSENT_KEY, "yes"); bar.remove(); load(); countLead(); });
  document.body.appendChild(bar);
}
