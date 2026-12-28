import Link from "./Link";
import playBadge from "./img/google-play-badge.webp";
import { PLAY_STORE_URL, WHATSAPP_URL } from "./config";

export function JsonLd({ data }) {
  // Static, build-time data only; "<" escaped so a value can never close the tag.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}

// Google's own badge artwork, which its rules say must not be redrawn or recoloured.
export function PlayBadge() {
  return (
    <a href={PLAY_STORE_URL} target="_blank" rel="noopener" className="playBadge">
      <img src={playBadge} alt="Get it on Google Play" width="564" height="168" loading="lazy" decoding="async" />
    </a>
  );
}

export function Faq({ items }) {
  return (
    <div className="faq">
      {items.map((f) => (
        <details key={f.question}>
          <summary>{f.question}</summary>
          <p>{f.answer}</p>
        </details>
      ))}
    </div>
  );
}


export function CtaBand({ title = "See Milik running your business.", text = "Book a free demo and we'll show you Milik working with your own properties, branches or staff. No commitment.", href = "/contact" }) {
  // href: where "Book a free demo" goes; a landing page with its own form passes "#demo"
  return (
    <section className="cta">
      <div className="wrap ctaIn">
        <div>
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
        <div className="btns">
          {href.startsWith("#")
            ? <a href={href} className="btn light">Book a free demo</a>
            : <Link href={href} className="btn light">Book a free demo</Link>}
          <a href={WHATSAPP_URL} className="btn ghostLight">Chat on WhatsApp</a>
        </div>
      </div>
    </section>
  );
}

export function Crumbs({ items }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      {items.map((c, i) => (
        <span key={c.href}>
          {i < items.length - 1 ? <Link href={c.href}>{c.name}</Link> : <span aria-current="page">{c.name}</span>}
        </span>
      ))}
    </nav>
  );
}

// One client quote with their logo (src/site/proof.js).
export function Quote({ quote }) {
  return (
    <figure className="quote">
      <blockquote>{quote.text}</blockquote>
      <figcaption>
        <img src={`/clients/${quote.logo}.webp`} alt="" width="56" height="56" loading="lazy" decoding="async" />
        <span><b>{quote.name}</b>{quote.role}</span>
      </figcaption>
    </figure>
  );
}
