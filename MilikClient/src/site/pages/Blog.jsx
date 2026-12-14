import SiteLayout from "../SiteLayout";
import useMarketingMeta from "../../marketing/hooks/useMarketingMeta";
import Link from "../Link";
import { CtaBand, Crumbs, JsonLd } from "../Blocks";
import { POSTS, formatDate } from "../blog/posts";
import { SITE_URL, appBySlug } from "../config";

export default function BlogIndex() {
  useMarketingMeta({
    title: "Guides for property managers, landlords and growing businesses",
    description: "Practical guides on rental income tax, landlord statements, deposits, M-Pesa reconciliation and running the books properly, from the team behind Milik.",
    path: "/guides",
  });

  return (
    <SiteLayout>
      <section className="hero prodHero guidesHero">
        <div className="wrap">
          <Crumbs items={[{ name: "Home", href: "/" }, { name: "Guides", href: "/guides" }]} />
          <h1><span className="kicker">Milik guides</span>Get the money side right.</h1>
          <p className="lead">Practical, worked-through guides on rent, tax, deposits and the books, written from building the system that does it.</p>
        </div>
      </section>

      <section className="band paper guidesBand">
        <div className="wrap">
          {POSTS.length ? (
            <ul className="postList">
              {POSTS.map((p) => (
                <li key={p.slug}>
                  <Link href={`/guides/${p.slug}`} className="postCard">
                    <small className="mono">{appBySlug[p.product]?.name || "Guide"} · {p.minutes} min read</small>
                    <b>{p.title}</b>
                    <span>{p.description}</span>
                    <small className="mono">{formatDate(p.date)}</small>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="lead">The first guides are on their way.</p>
          )}
        </div>
      </section>

      <CtaBand />
      <JsonLd data={{
        "@context": "https://schema.org",
        "@type": "Blog",
        name: "Milik guides",
        url: `${SITE_URL}/guides`,
        publisher: { "@id": `${SITE_URL}/#org` },
        blogPost: POSTS.map((p) => ({ "@type": "BlogPosting", headline: p.title, url: `${SITE_URL}/guides/${p.slug}`, datePublished: p.date })),
      }} />
    </SiteLayout>
  );
}
