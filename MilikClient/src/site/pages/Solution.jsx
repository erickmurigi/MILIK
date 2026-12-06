import SiteLayout from "../SiteLayout";
import useMarketingMeta from "../../marketing/hooks/useMarketingMeta";
import Link from "../Link";
import { Navigate, useParams } from "react-router-dom";
import { AppIcon, Mark } from "../Brand";
import { CtaBand, Crumbs, Faq, JsonLd } from "../Blocks";
import { faqLd } from "../ld";
import { SOLUTION_PAGES, appBySlug } from "../config";
import { SITE_URL, WHATSAPP_URL } from "../config";

export default function SolutionPage() {
  const { slug } = useParams();
  const page = SOLUTION_PAGES[slug];
  useMarketingMeta({ title: page ? `Milik ${page.title.replace(/^For /, "for ")}` : "Milik", description: page?.metaDescription, path: `/solutions/${slug}` });
  if (!page) return <Navigate to="/" replace />;
  const apps = (page.relevantProducts || []).map((s) => appBySlug[s]).filter(Boolean);

  return (
    <SiteLayout>
      <section className="hero prodHero">
        <div className="wrap heroGrid">
          <div>
            <Crumbs items={[{ name: "Home", href: "/" }, { name: "Solutions", href: "/#solutions" }, { name: page.title, href: `/solutions/${slug}` }]} />
            <h1><span className="kicker">Milik {page.title.replace(/^For /, "for ")}</span>{page.heroHeadline}</h1>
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

      {page.faqs?.length ? (
        <section className="band paper">
          <div className="wrap">
            <div className="sectionHead"><h2>Questions</h2></div>
            <Faq items={page.faqs} />
          </div>
        </section>
      ) : null}

      <CtaBand />
      <JsonLd data={{ "@context": "https://schema.org", "@graph": [
        { "@type": "BreadcrumbList", itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: page.title, item: `${SITE_URL}/solutions/${slug}` },
        ] },
        ...(page.faqs?.length ? [faqLd(page.faqs)] : []),
      ] }} />
    </SiteLayout>
  );
}
