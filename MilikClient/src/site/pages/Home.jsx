import SiteLayout from "../SiteLayout";
import useMarketingMeta from "../../marketing/hooks/useMarketingMeta";
import Link from "../Link";
import { AppIcon, Chain } from "../Brand";
import { CtaBand, Faq, JsonLd, PlayBadge } from "../Blocks";
import { faqLd } from "../ld";
import { APPS, SOLUTIONS } from "../config";
import appHome from "../img/app-home.webp";
import { WHATSAPP_URL, SITE_URL } from "../config";


const RENT_FLOW = [
  { title: "Tenant pays", description: "By M-Pesa or straight to your bank, like they do today." },
  { title: "Matched to the unit", description: "Milik finds the right invoice and sends the receipt." },
  { title: "Books updated", description: "Recorded in your accounts the moment it lands." },
  { title: "Landlord statement", description: "Your fee and the landlord's payout already worked out." },
  { title: "Rental tax ready", description: "The monthly rental income tax figure, done for you." },
];

const POINTS = [
  { title: "Get paid by M-Pesa or any bank", text: "Money lands, Milik matches it to the right invoice and sends the receipt. No more copying codes from SMS or bank slips." },
  { title: "Know your numbers today, not at month end", text: "Everything you do in Milik goes straight into your accounts. Your profit and loss is ready the moment you ask." },
  { title: "Your team, under control", text: "Managers, accountants, agents and staff each get their own login and see only what their job needs. Every action is recorded." },
  { title: "Every report in one click", text: "Landlord statements, rental income tax, payroll returns, VAT and withholding tax. Ready when the landlord, the auditor or KRA asks." },
];

// Real clients, logos supplied by Milik (public/clients). Quotes: wording approved by the named person.
const CLIENTS = [
  { name: "Great Lansba Realtors", logo: "great-lansba", w: 168, h: 160 },
  { name: "Lex Car, Carpet & Sofa Cleaners", logo: "lex", w: 297, h: 118 },
  // Sabaki Green Estate (Phileo): add back once they are live on Milik
  // { name: "Sabaki Green Estate", logo: "sabaki-green-estate", w: 355, h: 160 },
  { name: "Retro Agency Nanyuki", logo: "retro-agency", w: 148, h: 160 },
  { name: "Pink House Management Limited", logo: "phm", w: 160, h: 160 },
  { name: "Brighwoods Apartment Company", logo: "client-green-towers", w: 227, h: 160 },
];

// 4 copies: the strip moves by half its length (2 copies), which is wider than any screen
const LOGO_LOOP = [...CLIENTS, ...CLIENTS, ...CLIENTS, ...CLIENTS];

const QUOTES = [
  {
    text: "We look after properties for many landlords, and the monthly statements used to take us days. Now rent payments go to the right tenant on their own, and the statements are ready when we need them. Our landlords trust our numbers more than before.",
    name: "Orocho Eugene", role: "CEO, Great Lansba Realtors", logo: "great-lansba",
  },
  {
    text: "Before Milik, we wrote every job in a book and counted the money at night. Now every M-Pesa payment shows up on its own and the customer gets a message straight away. I can see the day's sales and what each worker has earned, even when I am not at the shop.",
    name: "Alex Mwendwa", role: "CEO, Lex Car, Carpet & Sofa Cleaners", logo: "lex",
  },
];

const FAQS = [
  { question: "What is Milik?", answer: "One business system: property management, property and land sales, car wash, HR and payroll, inventory and POS, and client billing, all sharing one set of accounting books." },
  { question: "Do I have to take every app?", answer: "No. Switch on only the apps your business needs. Accounting comes with every app, and Listings comes with Property Management." },
  { question: "Does Milik work with M-Pesa and my bank?", answer: "Yes. Milik works with M-Pesa and with banks. Equity, KCB and Co-op Bank are already connected, and we connect your bank as part of your setup. Every payment is matched to the right invoice and the receipt goes out on its own." },
  { question: "How is Milik priced?", answer: "A monthly subscription. Property Management is priced by the number of units you manage; the other apps are priced per business. Book a demo and we will quote for your size." },
  { question: "Can my whole team use it?", answer: "Yes. Each person gets their own login and role, with permissions set per app, and every action is recorded in the audit log." },
  { question: "Is there a mobile app?", answer: "Yes. The Milik app for Android is free on Google Play and covers property management, property sales, car wash, accounting, HR and inventory. Your team signs in with the same Milik login they use on the computer." },
];

export default function Home() {
  useMarketingMeta({ title: "Property management, sales, car wash, payroll & accounting software", description: "Milik runs property management, plot sales, car wash, HR and payroll, stock and client billing in one system, with M-Pesa and bank payments matched automatically and proper accounts built in.", path: "/" });
  return (
    <SiteLayout>
    <>
      <section className="mockHero">
        <div className="wrap">
          <h1>Every shilling. Every unit.<br />One system. <span className="stamp">RECONCILED</span></h1>
          <p className="lead">Property, plot sales, car wash, payroll, stock and books in one system. Get paid faster, stop chasing numbers, and see your whole business in one place.</p>
          <div className="btns">
            <Link href="/contact" className="btn">Book a free demo</Link>
            <a href={WHATSAPP_URL} className="btn ghost">Chat on WhatsApp</a>
          </div>
          <p className="proof" aria-label="Example of a matched payment">
            <b>✓ Confirmed</b><span>KES 25,000</span><span>Unit B4 · December rent</span><span>recorded in the books</span>
          </p>
        </div>
      </section>

      <section className="appStrip" id="apps" aria-label="Milik apps">
        <div className="wrap stripGrid">
          {APPS.map((a) => (
            <Link key={a.slug} href={"/products/" + a.slug} className="tile">
              <AppIcon glyph={a.glyph} size={44} />
              <b>{a.name}</b>
            </Link>
          ))}
        </div>
      </section>
      <div className="kikoi" role="presentation" />

      <section className="trusted" aria-label="Businesses that run on Milik">
        <div className="wrap">
          <p className="trustedLabel">Businesses running on Milik</p>
          {/* The list is repeated so the scrolling strip loops without a gap; only the first copy is
              read out by screen readers. It stops on hover and for people who turn off motion. */}
          <div className="marquee">
            <ul className="logos">
              {LOGO_LOOP.map((c, i) => (
                <li key={i} aria-hidden={i >= CLIENTS.length || undefined}>
                  <img src={`/clients/${c.logo}.webp`} alt="" width={c.w} height={c.h} loading="lazy" decoding="async" />
                  <span>{c.name}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <div className="sectionHead">
            <h2>Follow one payment through Milik.</h2>
            <p className="lead">A tenant pays rent. Here is everything Milik does next, on its own.</p>
          </div>
          <Chain steps={RENT_FLOW} label="One rent payment flowing through Milik" />
        </div>
      </section>

      <section className="band greenBand">
        <div className="wrap">
          <div className="sectionHead">
            <h2>Why businesses switch to Milik.</h2>
          </div>
          <div className="points">
            {POINTS.map((p) => (
              <div key={p.title}>
                <div className="sq" aria-hidden="true" />
                <h3>{p.title}</h3>
                <p>{p.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="band paper" aria-labelledby="quotesTitle">
        <div className="wrap">
          <div className="sectionHead"><h2 id="quotesTitle">In our clients' words.</h2></div>
          <div className="quotes">
            {QUOTES.map((q) => (
              <figure key={q.name} className="quote">
                <blockquote>{q.text}</blockquote>
                <figcaption>
                  <img src={`/clients/${q.logo}.webp`} alt="" width="56" height="56" loading="lazy" decoding="async" />
                  <span><b>{q.name}</b>{q.role}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      <section className="band" id="solutions">
        <div className="wrap">
          <div className="sectionHead">
            <h2>Made for your kind of business.</h2>
          </div>
          <div className="solutions">
            {SOLUTIONS.map((s) => (
              <Link key={s.slug} href={`/solutions/${s.slug}`} className="sol">{s.title}</Link>
            ))}
          </div>
        </div>
      </section>

      <section className="band paper" aria-labelledby="phoneTitle">
        <div className="wrap phoneGrid">
          <div>
            <h2 id="phoneTitle">Your business, in your pocket.</h2>
            <p className="lead">The Milik app for Android shows you the day the moment you open it, wherever you are.</p>
            <ul>
              <li>See what has been collected, what is owed and what needs attention.</li>
              <li>Record a receipt, a car wash job or a meter reading on the spot.</li>
              <li>Approve vouchers without going back to the office.</li>
            </ul>
            <PlayBadge />
            <p className="phoneNote">Free with your Milik account. Sign in with the same login.</p>
          </div>
          <img className="phone" src={appHome} alt="The Milik app's home screen, with sample figures" width="600" height="1300" loading="lazy" decoding="async" />
        </div>
      </section>

      <div className="kikoi" role="presentation" />

      <section className="band">
        <div className="wrap">
          <div className="sectionHead">
            <h2>Up and running, the right way.</h2>
          </div>
          <div className="steps">
            <div className="card"><h3>Book a demo</h3><p>Tell us which apps you need. We walk you through Milik using a setup like yours.</p></div>
            <div className="card"><h3>We set you up</h3><p>We load your properties, branches, staff and balances, and connect your M-Pesa and bank. You don't lift a finger.</p></div>
            <div className="card"><h3>Run your business</h3><p>Your team works in a live workspace from day one, not a sandbox you outgrow.</p></div>
          </div>
        </div>
      </section>

      <section className="band paper">
        <div className="wrap">
          <div className="sectionHead"><h2>Questions people ask</h2></div>
          <Faq items={FAQS} />
        </div>
      </section>

      <CtaBand />
      <JsonLd data={{ "@context": "https://schema.org", "@graph": [{ "@type": "WebPage", url: SITE_URL, name: "Milik" }, faqLd(FAQS)] }} />
    </>
    </SiteLayout>
  );
}
