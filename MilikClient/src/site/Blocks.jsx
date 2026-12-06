import Link from "./Link";
import { WHATSAPP_URL } from "./config";

export function JsonLd({ data }) {
  // Static, build-time data only; "<" escaped so a value can never close the tag.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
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


export function CtaBand({ title = "See Milik running your business.", text = "Book a free demo and we'll show you Milik working with your own properties, branches or staff. No commitment." }) {
  return (
    <section className="cta">
      <div className="wrap ctaIn">
        <div>
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
        <div className="btns">
          <Link href="/contact" className="btn light">Book a free demo</Link>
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
