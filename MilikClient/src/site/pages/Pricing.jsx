import SiteLayout from "../SiteLayout";
import useMarketingMeta from "../../marketing/hooks/useMarketingMeta";
import Link from "../Link";
import { AppIcon } from "../Brand";
import { CtaBand, Faq, JsonLd } from "../Blocks";
import { faqLd } from "../ld";
import { appByKey } from "../config";

// Pricing model only, no figures yet: per-unit pricing for property managers is
// still being designed. Never show an implementation/setup fee on the site.

const PLANS = [
  { key: "property_management", unit: "Per unit", text: "Priced by the number of units you manage, so a 20-unit landlord and a 2,000-unit agency each pay for their size.", feature: true },
  { key: "property_sales", unit: "Per business", text: "Priced for the size of your sales operation. Tell us your projects and agents." },
  { key: "car_wash", unit: "Per business", text: "Priced for the size of your operation. Tell us your branches." },
  { key: "human_resources", unit: "Per business", text: "Priced for the size of your team. Employee self-service is included." },
  { key: "inventory_pos", unit: "Per business", text: "Priced for the size of your operation. Tell us your locations and tills." },
  { key: "client_billing", unit: "Per business", text: "Priced for the size of your client book." },
];

const INCLUDED = [
  ["Accounting", "Proper accounts with every app: profit and loss, balance sheet, VAT and withholding tax reports."],
  ["Listings", "Vacant units published to Milik Listings, with Property Management."],
  ["Your whole team", "Logins with roles and per-app permissions, and a full audit log."],
  ["M-Pesa and bank connection", "Payments from M-Pesa and your bank matched to invoices and receipted automatically."],
];

const FAQS = [
  { question: "Is it a monthly subscription?", answer: "Yes. You pay monthly for the apps you use and can add apps as the business grows." },
  { question: "Is accounting extra?", answer: "No. Accounting is included with every Milik app." },
  { question: "Are SMS, M-Pesa and bank charges included?", answer: "SMS messages, M-Pesa and bank transaction charges are billed by those providers separately, as with any business software." },
  { question: "How do I get a price?", answer: "Book a demo or WhatsApp us with your size (units, branches, staff or clients) and we will send a quote." },
];

export default function Pricing() {
  useMarketingMeta({ title: "Pricing", description: "Milik pricing: a monthly subscription for the apps you use. Property management is priced per unit; accounting is included with every app.", path: "/pricing" });
  return (
    <SiteLayout>
    <>
      <section className="hero">
        <div className="wrap">
          <div className="sectionHead" style={{ marginBottom: 0 }}>
            <h1>Pay for the parts you <em>own</em>.</h1>
            <p className="lead">One monthly subscription for the apps you switch on. Accounting comes with every app.</p>
          </div>
        </div>
      </section>

      <section className="band paper" style={{ paddingTop: 48 }}>
        <div className="wrap">
          <div className="priceGrid">
            {PLANS.map((p) => {
              const app = appByKey[p.key];
              return (
                <div key={p.key} className={`price${p.feature ? " feature" : ""}`}>
                  <AppIcon glyph={app.glyph} size={48} />
                  <h2 style={{ fontSize: 22, margin: 0 }}>{app.name}</h2>
                  <span className="unit">{p.unit}</span>
                  <p>{p.text}</p>
                  <Link href={`/contact?app=${p.key}`} className={`btn${p.feature ? "" : " ghost"}`}>Get a quote</Link>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <div className="sectionHead"><h2>Included, whatever you choose</h2></div>
          <div className="grid2">
            {INCLUDED.map(([t, d]) => (
              <div key={t} className="card"><h3>{t}</h3><p>{d}</p></div>
            ))}
          </div>
        </div>
      </section>

      <section className="band paper">
        <div className="wrap">
          <div className="sectionHead"><h2>Pricing questions</h2></div>
          <Faq items={FAQS} />
        </div>
      </section>

      <CtaBand title="Get a price for your size." text="Tell us your units, branches, staff or clients and we will send a quote." />
      <JsonLd data={{ "@context": "https://schema.org", ...faqLd(FAQS) }} />
    </>
    </SiteLayout>
  );
}
