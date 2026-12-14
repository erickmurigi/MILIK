import SiteLayout from "../SiteLayout";
import useMarketingMeta from "../../marketing/hooks/useMarketingMeta";
import Link from "../Link";
import { Navigate, useParams } from "react-router-dom";
import { AppIcon } from "../Brand";
import { CtaBand, Crumbs, JsonLd } from "../Blocks";
import { POSTS, postBySlug, formatDate } from "../blog/posts";
import { SITE_URL, appBySlug } from "../config";

export default function BlogPost() {
  const { slug } = useParams();
  const post = postBySlug[slug];
  useMarketingMeta({ title: post?.title || "Guides", description: post?.description, path: `/guides/${slug}` });
  if (!post) return <Navigate to="/guides" replace />;

  const app = appBySlug[post.product];
  const url = `${SITE_URL}/guides/${slug}`;
  const more = POSTS.filter((p) => p.slug !== slug).sort((a, b) => (b.product === post.product) - (a.product === post.product)).slice(0, 3);

  return (
    <SiteLayout>
      <article>
        <section className="hero prodHero guidesHero">
          <div className="wrap postHead">
            <Crumbs items={[{ name: "Home", href: "/" }, { name: "Guides", href: "/guides" }]} />
            <h1>{post.title}</h1>
            <p className="lead">{post.description}</p>
            <p className="postMeta mono">
              {post.updated && post.updated !== post.date ? `Updated ${formatDate(post.updated)}` : formatDate(post.date)} · {post.minutes} min read
            </p>
          </div>
        </section>

        <section className="band postBand">
          <div className="wrap postGrid">
            <div className="prose" dangerouslySetInnerHTML={{ __html: post.html }} />
            <aside className="postSide">
              {post.contents.length > 2 ? (
                <nav className="toc" aria-label="In this guide">
                  <b>In this guide</b>
                  <ol>{post.contents.map((c) => <li key={c.id}><a href={`#${c.id}`}>{c.text}</a></li>)}</ol>
                </nav>
              ) : null}
              {app ? (
                <Link href={`/products/${app.slug}`} className="postApp">
                  <AppIcon glyph={app.glyph} size={44} />
                  <span><b>Milik {app.name}</b><small>{app.short}. See how it works.</small></span>
                </Link>
              ) : null}
            </aside>
          </div>
        </section>
      </article>

      {more.length ? (
        <section className="band paper">
          <div className="wrap">
            <div className="sectionHead"><h2>More guides</h2></div>
            <ul className="postList">
              {more.map((p) => (
                <li key={p.slug}>
                  <Link href={`/guides/${p.slug}`} className="postCard">
                    <b>{p.title}</b>
                    <span>{p.description}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <CtaBand />
      <JsonLd data={{ "@context": "https://schema.org", "@graph": [
        { "@type": "BreadcrumbList", itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: "Guides", item: `${SITE_URL}/guides` },
          { "@type": "ListItem", position: 3, name: post.title, item: url },
        ] },
        {
          "@type": "BlogPosting",
          headline: post.title,
          description: post.description,
          datePublished: post.date,
          dateModified: post.updated,
          mainEntityOfPage: url,
          author: { "@id": `${SITE_URL}/#org` },
          publisher: { "@id": `${SITE_URL}/#org` },
        },
      ] }} />
    </SiteLayout>
  );
}
