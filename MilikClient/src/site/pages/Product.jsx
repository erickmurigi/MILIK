import SiteLayout from "../SiteLayout";
import useMarketingMeta from "../../marketing/hooks/useMarketingMeta";
import Link from "../Link";
import { Navigate, useParams } from "react-router-dom";
import { AppIcon, Chain } from "../Brand";
import { CtaBand, Crumbs, Faq, JsonLd, PlayBadge } from "../Blocks";
import { faqLd } from "../ld";
import { withCommonFaqs } from "../commonFaqs";
import { APPS, ON_MOBILE, PAGES, appByKey, appBySlug } from "../config";
import { SITE_URL, WHATSAPP_URL } from "../config";

export default function ProductPage() {
  const { slug } = useParams();
  const app = appBySlug[slug];
  const page = PAGES[slug];
  useMarketingMeta({ title: app ? `${app.seo}: ${app.name}` : "Milik", description: page?.metaDescription, path: `/products/${slug}` });
  if (!app || !page) return <Navigate to="/" replace />;
  const onMobile = ON_MOBILE.includes(app.key);
  const faqs = withCommonFaqs(page.faqs);
  const url = `${SITE_URL}/products/${slug}`;
  const related = (page.connectedModules || []).map((k) => appByKey[k]).filter(Boolean);
  const others = APPS.filter((a) => a.slug !== slug && !related.includes(a)).slice(0, 4);

  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: app.name, item: url },
        ],
      },
      {
        "@type": "SoftwareApplication",
        name: `Milik ${app.name}`,
        applicationCategory: "BusinessApplication",
        operatingSystem: onMobile ? "Web, Android" : "Web",
        description: page.metaDescription,
        url,
        publisher: { "@id": `${SITE_URL}/#org` },
        areaServed: "KE",
      },
      faqLd(faqs),
    ],
  };

  return (
    <SiteLayout>
      <section className="hero prodHero">
        <div className="wrap heroGrid">
          <div>
            <Crumbs items={[{ name: "Home", href: "/" }, { name: "Apps", href: "/#apps" }, { name: app.name, href: `/products/${slug}` }]} />
            <h1>
              <span className="kicker"><AppIcon glyph={app.glyph} size={40} />{app.seo}</span>
              {page.heroHeadline}
            </h1>
            <p className="lead">{page.heroSubhead}</p>
            {app.included ? <p className="included">{app.key === "listings" ? "Included with Property Management." : "Included with every Milik app."}</p> : null}
            <div className="btns">
              <Link href={`/contact?app=${app.key}`} className="btn">Book a free demo</Link>
              <a href={WHATSAPP_URL} className="btn ghost">Chat on WhatsApp</a>
            </div>
            {onMobile ? <div className="alsoPhone"><PlayBadge /><span>Also on your Android phone.</span></div> : null}
          </div>
          <AppIcon glyph={app.glyph} size={300} className="heroMark" />
        </div>
      </section>

      <section className="band paper">
        <div className="wrap">
          <div className="sectionHead"><h2>Sound familiar?</h2></div>
          <div className="grid3">
            {page.problems.map((p) => (
              <div key={p.title} className="card pain"><h3>{p.title}</h3><p>{p.description}</p></div>
            ))}
          </div>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <div className="sectionHead"><h2>How it works</h2></div>
          <Chain steps={page.workflow} label={`How ${app.name} works`} />
        </div>
      </section>

      <section className="band paper">
        <div className="wrap">
          <div className="sectionHead"><h2>What {app.name} does</h2></div>
          <div className={page.featureGroups.length > 4 ? "grid3" : "grid2"}>
            {page.featureGroups.map((g) => (
              <div key={g.title} className="card feat">
                <h3>{g.title}</h3>
                <ul>{g.items.map((i) => <li key={i}>{i}</li>)}</ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <div className="sectionHead">
            <h2>{related.length > 1 ? "Works with every app" : "Connected to the rest of Milik"}</h2>
            <p className="lead">Same login, same books. Add apps as your business grows.</p>
          </div>
          <div className="related">
            {[...related, ...others].slice(0, 4).map((a) => (
              <Link key={a.slug} href={`/products/${a.slug}`} className="app">
                <AppIcon glyph={a.glyph} size={52} />
                <b>{a.name}</b>
                <small>{a.short}</small>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="band paper">
        <div className="wrap">
          <div className="sectionHead"><h2>{app.name}: questions</h2></div>
          <Faq items={faqs} />
        </div>
      </section>

      <CtaBand title={`See ${app.name} on your own setup.`} />
      <JsonLd data={ld} />
    </SiteLayout>
  );
}
