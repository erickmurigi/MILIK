import { useEffect } from "react";
import SiteLayout from "../SiteLayout";
import useMarketingMeta from "../../marketing/hooks/useMarketingMeta";
import Link from "../Link";
import { PHONE_DISPLAY, PHONE_TEL, WHATSAPP_URL } from "../config";
import { POSTS } from "../blog/posts";

// Where the demo form lands. Ads count a request here (src/site/tracking.js, once per request), so it is
// kept out of Google and the sitemap (noindex in scripts/prerenderSite.mjs). Greets the person by first
// name: the finished page has no app code, so a few lines of plain script fill it in.
const FILL_NAME = `(function(){try{var n=sessionStorage.getItem("milik_lead_name");var el=document.querySelector("[data-lead-name]");if(n&&el)el.textContent=", "+n;}catch(e){}})()`;

export default function ThankYou() {
  useMarketingMeta({ title: "Thank you", description: "Your Milik demo request has reached our team.", path: "/thank-you" });
  useEffect(() => {
    try {
      const name = sessionStorage.getItem("milik_lead_name");
      const el = document.querySelector("[data-lead-name]");
      if (name && el) el.textContent = `, ${name}`;
    } catch { /* storage blocked */ }
  }, []);
  const guides = POSTS.slice(0, 3);

  return (
    <SiteLayout>
      <section className="hero">
        <div className="wrap">
          <div className="sectionHead">
            <h1>Thank you<span data-lead-name />. We have your <em>request</em>.</h1>
            <p className="lead">Our team will call you within one working day to agree a time for your demo. We have also sent a confirmation to your email.</p>
            <div className="btns">
              <a href={WHATSAPP_URL} className="btn orange">Chat on WhatsApp now</a>
              <a href={`tel:${PHONE_TEL}`} className="btn ghost">Call {PHONE_DISPLAY}</a>
            </div>
          </div>
        </div>
      </section>

      <section className="band paper">
        <div className="wrap">
          <div className="sectionHead"><h2>What happens next</h2></div>
          <div className="steps">
            <div className="card"><h3>We call you</h3><p>We agree a time that suits you and ask a few questions about your business.</p></div>
            <div className="card"><h3>Your demo</h3><p>We show you Milik working on a setup like yours, and answer every question you have.</p></div>
            <div className="card"><h3>If it fits, we set you up</h3><p>We move your records in, connect your M-Pesa and bank, and train your team.</p></div>
          </div>
        </div>
      </section>

      {guides.length ? (
        <section className="band">
          <div className="wrap">
            <div className="sectionHead"><h2>While you wait</h2></div>
            <ul className="postList">
              {guides.map((p) => (
                <li key={p.slug}>
                  <Link href={`/guides/${p.slug}`} className="postCard"><b>{p.title}</b><span>{p.description}</span></Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}
      <script dangerouslySetInnerHTML={{ __html: FILL_NAME }} />
    </SiteLayout>
  );
}
