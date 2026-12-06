import React from "react";
import { Link, useLocation } from "react-router-dom";
import {
  FaArrowRight,
  FaBook,
  FaCheckCircle,
  FaClipboardList,
  FaHandshake,
  FaHeadset,
  FaIndustry,
  FaMobileAlt,
  FaPhoneAlt,
  FaUniversity,
  FaWhatsapp,
} from "react-icons/fa";
import MarketingLayout from "../layout/MarketingLayout";
import BrandPattern from "../components/BrandPattern";
import StatTile from "../components/StatTile";
import Eyebrow from "../components/Eyebrow";
import FaqAccordion from "../components/FaqAccordion";
import { PRODUCTS, REQUESTABLE_PRODUCTS } from "../content/products";
import { SOLUTION_PAGES } from "../content/solutionPages";
import { PHONE_DISPLAY, PHONE_TEL, WHATSAPP_URL, EMAIL, LISTINGS_SITE_URL } from "../content/contact";

const SOLUTIONS = Object.entries(SOLUTION_PAGES).map(([slug, s]) => ({ slug, title: s.title, heroSubhead: s.heroSubhead }));

const WHY_MILIK = [
  {
    icon: <FaBook />,
    title: "Integrated Financial Accounting",
    description: "A full Chart of Accounts, Trial Balance and Balance Sheet, built into every module at no extra cost.",
  },
  {
    icon: <FaUniversity />,
    title: "M-Pesa Payments & Bank Reconciliation",
    description: "Rent and job payments matched to invoices automatically; bank statements reconciled against the ledger.",
  },
  {
    icon: <FaMobileAlt />,
    title: "Mobile Application",
    description: "The Milik mobile app puts property, car wash and accounting workflows in your pocket.",
  },
  {
    icon: <FaHeadset />,
    title: "Personal Onboarding & Support",
    description: "Our team sets up your workspace and reaches out personally — no self-serve sandbox to figure out alone.",
  },
  {
    icon: <FaIndustry />,
    title: "Solutions for Different Industries",
    description: "Property, car wash, HR, inventory and property sales — each built around how that business actually runs.",
  },
];

const ACCOUNTING_POINTS = [
  "Every receipt, invoice and payroll run posts to the Chart of Accounts the moment it happens.",
  "Landlord statements calculate management fees and remittances automatically — no spreadsheet math.",
  "Trial Balance, Income Statement and Balance Sheet are always current, never a month-end scramble.",
];

const STEPS = [
  {
    num: "01",
    icon: <FaClipboardList />,
    title: "Book your free demo",
    description: "Tell us which modules your business needs. No sales call required to get started.",
  },
  {
    num: "02",
    icon: <FaHandshake />,
    title: "We reach out personally",
    description: "Our team contacts you within 24 hours to walk you through the system and set up your workspace.",
  },
  {
    num: "03",
    icon: <FaCheckCircle />,
    title: "Start in your live workspace",
    description: "Your data, your settings, your team — ready from day one, no generic sandbox to migrate out of later.",
  },
];

const LISTING_SAMPLES = [
  { title: "2 Bedroom · Kilimani, Nairobi", price: "KES 45,000 / mo" },
  { title: "Studio · Westlands, Nairobi", price: "KES 22,000 / mo" },
  { title: "3 Bedroom · Ruaka, Kiambu", price: "KES 65,000 / mo" },
  { title: "Bedsitter · Kasarani, Nairobi", price: "KES 12,000 / mo" },
  { title: "1 Bedroom · Nyali, Mombasa", price: "KES 28,000 / mo" },
];

const FAQS = [
  {
    question: "What is Milik?",
    answer: "A business management system built for Kenya — property management, car wash, HR, inventory and property sales, each with a proper accounting layer underneath.",
  },
  {
    question: "Which products does Milik include?",
    answer: "Property Management (tenant billing, M-Pesa collections, landlord statements), Car Wash (job tracking, loyalty, commissions), HR (payroll, leave, appraisals), Inventory & POS (stock, purchase orders, point of sale) and Property Sales (listings, buyers, agents, deal pipeline) — plus Financial Accounting, included with every one of them. You only activate what your business needs.",
  },
  {
    question: "Does Milik work with M-Pesa for rent collection?",
    answer: "Yes — it's one of the most-used features. Tenants pay rent to your M-Pesa Paybill number, Milik matches the payment to the right invoice and generates a receipt automatically.",
  },
  {
    question: "How much does Milik cost?",
    answer: "Property Management starts at KES 3,500/month and scales with the number of units you manage, up through larger portfolios — book a free demo and we'll quote your exact bracket. Car Wash, HR, Inventory and Property Sales are priced per business — contact us for a quote.",
  },
  {
    question: "Can I manage multiple landlords and properties in one workspace?",
    answer: "Yes, with no limit on landlords or properties. Bedsitters, apartments, commercial and mixed-use can sit under one login, and each landlord gets their own statement, commission deduction and remittance record.",
  },
  {
    question: "Does the car wash product have a loyalty program?",
    answer: "Yes. Customers are tracked by vehicle plate, stamps are awarded per job, and the reward is applied automatically once they hit your set threshold — with an SMS sent to the customer.",
  },
  {
    question: "What financial reports does Milik produce?",
    answer: "Trial Balance, Income Statement, Balance Sheet, landlord remittance statements, rental collection summaries, aged receivables and rental tax (MRI) reports — all from the same accounting data.",
  },
  {
    question: "How many users can access the same Milik workspace?",
    answer: "As many as your plan supports. Each user gets their own login with a role — Administrator, Manager, Accountant, Agent or Viewer — and permissions are set per module.",
  },
];

/** Hero's "see what Milik tracks" panel — built, not screenshotted. */
function HeroVisual() {
  return (
    <BrandPattern eyebrow="What Milik tracks for you · example workspace">
      <div className="grid grid-cols-2 gap-3">
        <StatTile label="Units managed" value="13" />
        <StatTile label="Occupancy" value="46.2%" />
        <StatTile label="Collected this month" value="KSh 41.0K" big accent className="col-span-2" />
        <StatTile label="Collection rate" value="17.9%" />
        <StatTile label="Open invoices" value="2" />
      </div>
    </BrandPattern>
  );
}

/** Coded landlord-statement preview for the accounting-proof section — same
 * reasoning as HeroVisual: built, not screenshotted, so it can't go stale. */
function StatementPreview() {
  return (
    <div className="border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-3 bg-[#0B3B2E] px-5 py-4 text-white">
        <div className="flex items-center gap-3">
          <img src="/milik-icon-white.png" alt="" className="h-8 w-8 flex-shrink-0 object-contain" />
          <div>
            <p className="text-sm font-extrabold">Sunset Apartments</p>
            <p className="text-[10px] uppercase tracking-[0.16em] text-white/60">Property account statement</p>
          </div>
        </div>
        <p className="hidden flex-shrink-0 text-[10px] font-bold uppercase tracking-[0.16em] text-white/60 sm:block">Example statement</p>
      </div>
      <div className="grid grid-cols-2 gap-3 p-5">
        <StatTile label="Property" value="Sunset Apts" />
        <StatTile label="Landlord" value="J. Mwangi" />
        <StatTile label="Statement no." value="STMT-0042" />
        <StatTile label="Settlement due" value="KSh 82,400" accent />
      </div>
    </div>
  );
}

function Home() {
  const location = useLocation();
  const [cameFromListings, setCameFromListings] = React.useState(false);
  const openDemoRef = React.useRef(null);

  // Deep link from Milik Listings' "List with Milik" button (?trial=1)
  // straight into the demo request form, instead of making prospects hunt
  // for the CTA. MarketingLayout owns the modal state, so we stash its
  // `openDemo` callback in a ref (set synchronously during render, below)
  // and call it from this mount effect, which always runs after render/commit.
  React.useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("trial") === "1") {
      setCameFromListings(true);
      openDemoRef.current?.(["property_management"]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <MarketingLayout>
      {(openDemo) => {
        openDemoRef.current = openDemo;

        return (
          <>
            {cameFromListings && (
              <div className="border-b border-[#F85A00]/30 bg-[#F85A00]/10">
                <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-3 text-center sm:flex-row sm:px-6 sm:text-left lg:px-8">
                  <p className="text-sm font-bold text-[#0B3B2E]">
                    Coming from Milik Listings — tell us about your properties below and we'll set you up to list vacant units.
                  </p>
                </div>
              </div>
            )}

            {/* ── Hero ── */}
            <section className="relative overflow-hidden bg-[#0B3B2E]">
              <svg aria-hidden className="pointer-events-none absolute -left-20 -top-20 h-96 w-96 opacity-60" viewBox="0 0 360 360" fill="none">
                <rect x="0" y="0" width="220" height="220" stroke="white" strokeOpacity="0.06" strokeWidth="16" />
                <rect x="110" y="90" width="180" height="180" stroke="#F85A00" strokeOpacity="0.12" strokeWidth="12" />
              </svg>

              <div className="relative mx-auto grid max-w-[90rem] gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[1.5fr_0.85fr_0.55fr] lg:items-start lg:gap-8 lg:px-8 lg:py-16">
                <div>
                  <div className="inline-flex items-center gap-2 border border-white/20 bg-white/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.24em] text-[#F85A00]">
                    Own every part of your business.
                  </div>
                  <h1 className="mt-4 text-3xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-4xl lg:text-[2.75rem]">
                    Run your whole business. One system, one set of accounting books.
                  </h1>
                  <p className="mt-4 max-w-xl text-base leading-7 text-white/75">
                    Property management, car wash, HR, inventory and property sales — each built for how that business actually works, with M-Pesa payments, payroll, stock and sales all posting straight to one real Chart of Accounts. One login, real financial reports, no spreadsheets stitched together at month-end.
                  </p>

                  <div className="mt-7 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => openDemo()}
                      className="inline-flex items-center gap-2 border border-[#F85A00] bg-[#F85A00] px-6 py-3.5 text-sm font-bold text-white shadow-[0_10px_24px_-8px_rgba(248, 90, 0,0.55)] transition hover:bg-[#D94E00]"
                    >
                      Book a Free Demo <FaArrowRight />
                    </button>
                    <a
                      href="#modules"
                      className="inline-flex items-center gap-2 border border-white/40 px-5 py-3.5 text-sm font-bold text-white transition hover:bg-white/10"
                    >
                      Explore Solutions
                    </a>
                    <a href={`tel:${PHONE_TEL}`} title={`Call ${PHONE_DISPLAY}`} className="inline-flex items-center gap-2 border border-white/20 bg-white/5 px-3.5 py-3 text-xs font-bold text-white/80 transition hover:border-white/40 hover:text-white">
                      <FaPhoneAlt className="text-[11px]" /> Call
                    </a>
                    <a href={WHATSAPP_URL} target="_blank" rel="noreferrer" title={`WhatsApp ${PHONE_DISPLAY}`} className="inline-flex items-center gap-2 border border-[#18a06f]/40 bg-[#18a06f]/15 px-3.5 py-3 text-xs font-bold text-white transition hover:bg-[#18a06f]">
                      <FaWhatsapp className="text-sm" /> WhatsApp
                    </a>
                  </div>
                </div>

                <HeroVisual />

                <div className="flex flex-col gap-2">
                  <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/40 lg:mt-1">Jump to a product</p>
                  {PRODUCTS.map((p) => {
                    const Icon = p.icon;
                    return (
                      <Link
                        key={p.key}
                        to={p.href}
                        className="flex items-center gap-2 border border-white/15 bg-white/5 px-3.5 py-3 text-xs font-bold text-white/85 transition hover:border-[#F85A00]/50 hover:bg-white/10 hover:text-[#F85A00]"
                      >
                        <Icon className="flex-shrink-0 text-xs" /> {p.title}
                      </Link>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* ── Product ecosystem — six equally-weighted products, right after the hero so a
                visitor sees the full catalog before anything else (Odoo-style: catalog first). ── */}
            <section id="modules" className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
              <div className="max-w-2xl">
                <Eyebrow>Explore the Milik ecosystem</Eyebrow>
                <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">A complete suite of business solutions, all in one platform.</h2>
                <p className="mt-3 text-sm leading-7 text-slate-600">
                  Take one product or stack several. Each runs independently and every one includes a full accounting layer — Chart of Accounts, journals, Trial Balance and financial reports.
                </p>
              </div>
              <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
                {PRODUCTS.map((p) => {
                  const Icon = p.icon;
                  const card = (
                    <>
                      <div className="inline-flex border border-slate-200 bg-slate-50 p-2.5 text-lg text-[#0B3B2E]"><Icon /></div>
                      <h3 className="mt-3 text-sm font-extrabold text-slate-900">{p.title}</h3>
                      <p className="mt-1.5 text-xs leading-5 text-slate-600">{p.description}</p>
                      <p className="mt-3 inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-[#0B3B2E]">
                        {p.included ? "Included with every module" : "Explore product"}
                        {!p.included && <FaArrowRight className="text-[9px] transition group-hover:translate-x-0.5" />}
                      </p>
                    </>
                  );
                  const className = "group border border-slate-200 bg-white p-5 transition hover:border-[#0B3B2E]";
                  return p.href.startsWith("#")
                    ? <a key={p.key} href={p.href} className={className}>{card}</a>
                    : <Link key={p.key} to={p.href} className={className}>{card}</Link>;
                })}
              </div>
            </section>

            {/* ── Why Businesses Choose MILIK ── */}
            <section className="border-b border-slate-200 bg-white py-14">
              <div className="mx-auto max-w-7xl px-4 text-center sm:px-6 lg:px-8">
                <Eyebrow>Why businesses choose MILIK</Eyebrow>
                <h2 className="mx-auto mt-2 max-w-2xl text-2xl font-extrabold text-slate-950 sm:text-3xl">Everything that matters, already built in.</h2>
              </div>
              <div className="mx-auto mt-8 grid max-w-7xl gap-px bg-slate-200 sm:grid-cols-2 lg:grid-cols-5">
                {WHY_MILIK.map((cap) => (
                  <div key={cap.title} className="bg-white p-6 text-left">
                    <div className="inline-flex border border-slate-200 bg-slate-50 p-2.5 text-lg text-[#0B3B2E]">{cap.icon}</div>
                    <h3 className="mt-3 text-sm font-extrabold text-slate-900">{cap.title}</h3>
                    <p className="mt-1.5 text-xs leading-5 text-slate-600">{cap.description}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* ── Industry solutions ── */}
            <section className="border-b border-slate-200 bg-white py-14">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                <div className="max-w-2xl">
                  <Eyebrow>Industry solutions</Eyebrow>
                  <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Not sure where to start? Find your business type.</h2>
                </div>
                <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {SOLUTIONS.map((s) => (
                    <Link key={s.slug} to={`/solutions/${s.slug}`} className="group border border-slate-200 bg-[#f7faf8] p-5 transition hover:border-[#0B3B2E]">
                      <h3 className="text-sm font-extrabold text-slate-900">{s.title}</h3>
                      <p className="mt-1.5 text-xs leading-5 text-slate-600">{s.heroSubhead}</p>
                      <p className="mt-3 inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-[#0B3B2E]">
                        See how <FaArrowRight className="text-[9px] transition group-hover:translate-x-0.5" />
                      </p>
                    </Link>
                  ))}
                </div>
              </div>
            </section>

            {/* ── Connected operations / accounting proof ── */}
            <section id="accounting" className="border-y border-slate-200 bg-[#f7faf8]">
              <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-2 lg:items-center lg:px-8">
                <div>
                  <Eyebrow>One Platform. Connected Operations.</Eyebrow>
                  <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Every receipt becomes a journal entry. Automatically.</h2>
                  <ul className="mt-5 space-y-3">
                    {ACCOUNTING_POINTS.map((point) => (
                      <li key={point} className="flex items-start gap-3 text-sm leading-6 text-slate-700">
                        <FaCheckCircle className="mt-1 flex-shrink-0 text-[#0B3B2E]" />
                        {point}
                      </li>
                    ))}
                  </ul>
                </div>
                <StatementPreview />
              </div>
            </section>

            {/* ── Pricing ── */}
            <section id="pricing" className="border-y border-slate-200 bg-white py-14">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                <div className="max-w-3xl">
                  <Eyebrow>Pricing</Eyebrow>
                  <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">One price per module. Accounting always included.</h2>
                  <p className="mt-3 text-sm leading-7 text-slate-600">
                    Choose the module your business needs. Every module activates independently and ships with a full accounting backbone — Chart of Accounts, Trial Balance and financial reports — at no extra module-purchase cost.
                  </p>
                </div>

                <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                  {REQUESTABLE_PRODUCTS.map((p) => {
                    const Icon = p.icon;
                    return (
                      <div
                        key={p.key}
                        className={`flex flex-col border p-5 ${p.featured ? "border-[#0B3B2E] bg-[#0B3B2E]/[0.03]" : "border-slate-200 bg-white"}`}
                      >
                        <div className="inline-flex border border-slate-200 bg-slate-50 p-2.5 text-lg text-[#0B3B2E]"><Icon /></div>
                        <h3 className="mt-3 text-sm font-extrabold text-slate-900">{p.title}</h3>
                        <p className="mt-1.5 flex-1 text-xs leading-5 text-slate-600">{p.description}</p>
                        <div className="mt-4">
                          <p className="text-lg font-extrabold text-slate-900">{p.price}</p>
                          {p.priceMeta ? <p className="text-xs text-slate-500">{p.priceMeta}</p> : null}
                          <p className="mt-0.5 text-xs text-slate-400">{p.priceNote}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openDemo([p.key])}
                          className={`mt-4 inline-flex items-center justify-center gap-2 border px-4 py-2.5 text-xs font-bold uppercase tracking-[0.12em] transition ${
                            p.featured
                              ? "border-[#F85A00] bg-[#F85A00] text-white hover:bg-[#D94E00]"
                              : "border-[#0B3B2E] text-[#0B3B2E] hover:bg-[#0B3B2E] hover:text-white"
                          }`}
                        >
                          {p.cta} <FaArrowRight className="text-[10px]" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-10 border border-slate-800 bg-slate-900 p-6 text-white sm:p-8">
                  <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#F85A00]">Car Wash · HR · Inventory & POS · Property Sales</p>
                      <h3 className="mt-2 text-lg font-extrabold sm:text-xl">Need pricing for another module? Talk to us.</h3>
                      <p className="mt-2 max-w-xl text-sm leading-6 text-white/75">Each module is priced per business based on size, usage and whether you're bundling multiple modules — same-day response.</p>
                    </div>
                    <div className="flex flex-shrink-0 flex-wrap gap-3">
                      <a href={`mailto:${EMAIL}?subject=Milik%20Module%20Pricing%20Enquiry`} className="inline-flex items-center gap-2 border border-white bg-white px-5 py-2.5 text-sm font-bold text-[#0B3B2E] transition hover:bg-slate-100">
                        Email us <FaArrowRight />
                      </a>
                      <a href={WHATSAPP_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 border border-white/40 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-white/10">
                        <FaWhatsapp /> WhatsApp
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* ── How it works ── */}
            <section id="how-it-works" className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
              <div className="max-w-2xl">
                <Eyebrow>How it works</Eyebrow>
                <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">From your first request to a live workspace.</h2>
              </div>
              <div className="mt-8 grid gap-4 lg:grid-cols-3">
                {STEPS.map((step) => (
                  <div key={step.title} className="relative border border-slate-200 bg-[#f7faf8] p-6">
                    <span className="absolute right-4 top-3 select-none text-5xl font-extrabold leading-none text-[#0B3B2E]/[0.06]">{step.num}</span>
                    <div className="inline-flex h-10 w-10 items-center justify-center border border-[#0B3B2E] bg-[#0B3B2E] text-base text-white">
                      {step.icon}
                    </div>
                    <h3 className="mt-4 text-base font-extrabold text-slate-900">{step.title}</h3>
                    <p className="mt-2 text-sm leading-6 text-slate-600">{step.description}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* ── FAQ ── */}
            <section id="faq" className="border-t border-slate-200 bg-[#f7faf8] py-14">
              <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
                <div className="text-center">
                  <Eyebrow>FAQ</Eyebrow>
                  <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Questions prospects often ask before they buy.</h2>
                </div>
                <div className="mt-8">
                  <FaqAccordion items={FAQS} />
                </div>
              </div>
            </section>

            {/* ── Listings cross-promo — moved here, right before the closing CTA, so it reads as
                a closing bonus rather than a detour in the main sales narrative. ── */}
            <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
              <div className="grid gap-8 border border-[#0B3B2E] bg-[#0B3B2E] p-8 text-white lg:grid-cols-[1.1fr_0.9fr] lg:items-start lg:p-12">
                <div>
                  <p className="inline-flex items-center gap-2 border border-white/20 bg-white/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.22em] text-[#F85A00]">
                    Included with Property Management
                  </p>
                  <h2 className="mt-4 text-2xl font-extrabold leading-tight sm:text-3xl">Your vacant units, seen by renters searching right now.</h2>
                  <p className="mt-3 text-sm leading-7 text-white/75">
                    Every property manager and landlord on Milik can publish vacant units to Milik Listings — a dedicated rental search site — at no extra cost. More people search for a place to rent every day than search for property management software, so your units get found without extra marketing spend.
                  </p>
                  <ul className="mt-5 space-y-2 text-sm text-white/85">
                    <li className="flex items-center gap-2"><FaCheckCircle className="flex-shrink-0 text-[#F85A00]" /> Toggle a unit public and it's live — no separate setup</li>
                    <li className="flex items-center gap-2"><FaCheckCircle className="flex-shrink-0 text-[#F85A00]" /> Inquiries land as leads in your dashboard, not lost DMs</li>
                    <li className="flex items-center gap-2"><FaCheckCircle className="flex-shrink-0 text-[#F85A00]" /> A verified badge builds renter trust over informal listings</li>
                  </ul>
                  <div className="mt-6 flex flex-wrap gap-3">
                    <a
                      href={LISTINGS_SITE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 border border-[#F85A00] bg-[#F85A00] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#D94E00]"
                    >
                      Browse Live Listings <FaArrowRight />
                    </a>
                    <button
                      type="button"
                      onClick={() => openDemo(["property_management"])}
                      className="inline-flex items-center gap-2 border border-white/40 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-white/10"
                    >
                      List My Properties
                    </button>
                  </div>
                </div>

                <div className="flex flex-col divide-y divide-white/10 border border-white/15 bg-white/5">
                  {LISTING_SAMPLES.map((row) => (
                    <div key={row.title} className="flex items-center justify-between gap-3 px-4 py-3.5">
                      <span className="text-xs font-semibold text-white/90">{row.title}</span>
                      <span className="text-xs font-extrabold text-[#F85A00]">{row.price}</span>
                    </div>
                  ))}
                  <div className="px-4 py-3.5 text-center text-[10px] font-bold uppercase tracking-[0.18em] text-white/50">
                    + live units from Milik customers
                  </div>
                </div>
              </div>
            </section>

            {/* ── Final CTA ── */}
            <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
              <div className="relative overflow-hidden border border-[#0B3B2E] bg-[#0B3B2E] p-8 sm:p-12">
                <svg aria-hidden className="pointer-events-none absolute -right-16 -top-16 hidden h-72 w-72 opacity-50 sm:block" viewBox="0 0 300 300" fill="none">
                  <rect x="20" y="20" width="170" height="170" stroke="#F85A00" strokeOpacity="0.18" strokeWidth="12" />
                  <rect x="90" y="90" width="150" height="150" stroke="white" strokeOpacity="0.08" strokeWidth="10" />
                </svg>
                <div className="relative grid gap-6 lg:grid-cols-[1fr_auto] lg:items-center">
                  <div>
                    <Eyebrow>Ready to get started?</Eyebrow>
                    <h2 className="mt-2 text-2xl font-extrabold text-white sm:text-3xl">Ready to manage your business the Milik way?</h2>
                    <p className="mt-3 max-w-xl text-sm leading-6 text-white/75">
                      Book a free demo and our team will reach out personally to get you started — no automated signup, no waiting around.
                    </p>
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <button
                      type="button"
                      onClick={() => openDemo()}
                      className="inline-flex items-center justify-center gap-2 border border-[#F85A00] bg-[#F85A00] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#D94E00]"
                    >
                      Book a Free Demo <FaArrowRight />
                    </button>
                    <Link
                      to="/login"
                      className="inline-flex items-center justify-center gap-2 border border-white/40 px-5 py-3 text-sm font-bold text-white transition hover:bg-white/10"
                    >
                      Existing customer sign in
                    </Link>
                  </div>
                </div>
              </div>
            </section>
          </>
        );
      }}
    </MarketingLayout>
  );
}

export default Home;
