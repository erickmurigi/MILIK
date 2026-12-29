import SiteLayout from "../SiteLayout";
import useMarketingMeta from "../../marketing/hooks/useMarketingMeta";
import Link from "../Link";
import { Navigate, useParams } from "react-router-dom";
import { AppIcon, Mark } from "../Brand";
import { CtaBand, Crumbs, Faq, JsonLd, Quote } from "../Blocks";
import DemoForm from "../DemoForm";
import { CarWashSnapshots, PropertySnapshots } from "../Snapshots";
import { quoteByLogo } from "../proof";
import { faqLd } from "../ld";
import { withCommonFaqs } from "../commonFaqs";
import { SOLUTION_PAGES, appBySlug } from "../config";
import { SITE_URL, WHATSAPP_URL, PHONE_DISPLAY } from "../config";

// Sample product views per landing page (src/site/Snapshots.jsx)
const SNAPSHOTS = {
  "property-managers": () => <PropertySnapshots />,
  landlords: () => <PropertySnapshots owner />,
  "car-wash-businesses": CarWashSnapshots,
};

export default function SolutionPage() {
  const { slug } = useParams();
  const page = SOLUTION_PAGES[slug];
  useMarketingMeta({ title: page ? `Milik ${page.title.replace(/^For /, "for ")}` : "Milik", description: page?.metaDescription, path: `/solutions/${slug}` });
  if (!page) return <Navigate to="/" replace />;
  const apps = (page.relevantProducts || []).map((s) => appBySlug[s]).filter(Boolean);
  const land = page.landing;
  // a landing page answers the common doubts in its own words; the others add the shared ones
  const faqs = land?.faqs || withCommonFaqs(page.faqs);
  const crumbs = <Crumbs items={[{ name: "Home", href: "/" }, { name: "Solutions", href: "/#solutions" }, { name: page.title, href: `/solutions/${slug}` }]} />;
  const kicker = <span className="kicker">Milik {page.title.replace(/^For /, "for ")}</span>;

  return (
    <SiteLayout>
      {land ? (
        <LandingBody page={page} land={land} slug={slug} crumbs={crumbs} kicker={kicker} />
      ) : (
        <>
          <section className="hero prodHero">
            <div className="wrap heroGrid">
              <div>
                {crumbs}
                <h1>{kicker}{page.heroHeadline}</h1>
                <p className="lead">{page.heroSubhead}</p>
                <div className="btns">
                  <Link href="/contact" className="btn">Book a free demo</Link>
                  <a href={WHATSAPP_URL} className="btn ghost">Chat on WhatsApp</a>
                </div>
              </div>
              <Mark className="heroMark" animate />
            </div>
          </section>

          <section className="band paper">
            <div className="wrap grid2">
              <div className="card pain">
                <h2 style={{ fontSize: 26 }}>Where it hurts today</h2>
                <div className="feat"><ul>{page.painPoints.map((p) => <li key={p}>{p}</li>)}</ul></div>
              </div>
              <div className="card">
                <h2 style={{ fontSize: 26 }}>What changes with Milik</h2>
                <div className="feat"><ul>{page.whyMilik.map((p) => <li key={p}>{p}</li>)}</ul></div>
              </div>
            </div>
          </section>
        </>
      )}

      {apps.length ? (
        <section className="band">
          <div className="wrap">
            <div className="sectionHead"><h2>The apps you would use</h2></div>
            <div className="related">
              {apps.map((a) => (
                <Link key={a.slug} href={`/products/${a.slug}`} className="app">
                  <AppIcon glyph={a.glyph} size={56} />
                  <b>{a.name}</b>
                  <small>{a.short}</small>
                </Link>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {faqs.length ? (
        <section className="band paper">
          <div className="wrap">
            <div className="sectionHead"><h2>{land ? "Questions people ask us" : "Questions"}</h2></div>
            <Faq items={faqs} />
          </div>
        </section>
      ) : null}

      {land
        ? <CtaBand title={land.closingTitle} text={land.closingText} href="#demo" />
        : <CtaBand />}
      <JsonLd data={{ "@context": "https://schema.org", "@graph": [
        { "@type": "BreadcrumbList", itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: page.title, item: `${SITE_URL}/solutions/${slug}` },
        ] },
        ...(faqs.length ? [faqLd(faqs)] : []),
      ] }} />
    </SiteLayout>
  );
}

// The ad landing page: the visitor's problem first, the form right there, then proof, how switching works and
// the questions people worry about. Content lives in marketing/content/solutionPages.js (`landing`).
function LandingBody({ land, slug, crumbs, kicker }) {
  const Snapshots = SNAPSHOTS[slug];
  const quote = land.proofQuote ? quoteByLogo[land.proofQuote] : null;
  return (
    <>
      <section className="hero prodHero landHero">
        <div className="wrap landGrid">
          <div>
            {crumbs}
            <h1>{kicker}{land.heroHeadline}</h1>
            <p className="lead">{land.heroSubhead}</p>
            {land.heroPoints?.length ? (
              <ul className="landPoints">{land.heroPoints.map((p) => <li key={p}>{p}</li>)}</ul>
            ) : null}
            <p className="landReach">Prefer to talk? <a href={WHATSAPP_URL}>WhatsApp us on {PHONE_DISPLAY}</a></p>
          </div>
          <div id="demo" className="landForm">
            <h2>Book a free demo</h2>
            <p>We call you, then show you Milik on a setup like yours. No commitment.</p>
            <DemoForm app={land.app} hint={land.formHint} />
          </div>
        </div>
      </section>

      <section className="band paper">
        <div className="wrap">
          <div className="sectionHead">
            <h2>{land.problemsTitle}</h2>
            {land.problemsLead ? <p className="lead">{land.problemsLead}</p> : null}
          </div>
          <div className="fixes">
            {land.problems.map((p) => (
              <div key={p.pain} className="fix">
                <p className="fixPain">{p.pain}</p>
                <p className="fixHow"><b>With Milik:</b> {p.fix}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {Snapshots ? (
        <section className="band">
          <div className="wrap">
            <div className="sectionHead">
              <h2>{land.snapshotsTitle}</h2>
              {land.snapshotsLead ? <p className="lead">{land.snapshotsLead}</p> : null}
            </div>
            <Snapshots />
          </div>
        </section>
      ) : null}

      {quote ? (
        <section className="band paper">
          <div className="wrap landQuote">
            <div className="sectionHead"><h2>{land.proofTitle || "From a property manager using Milik"}</h2></div>
            <Quote quote={quote} />
          </div>
        </section>
      ) : null}

      {land.switchSteps?.length ? (
        <section className="band">
          <div className="wrap">
            <div className="sectionHead">
              <h2>{land.switchTitle}</h2>
              {land.switchLead ? <p className="lead">{land.switchLead}</p> : null}
            </div>
            <div className="steps">
              {land.switchSteps.map((s) => <div key={s.title} className="card"><h3>{s.title}</h3><p>{s.text}</p></div>)}
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
