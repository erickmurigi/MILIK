// Blog articles live as Markdown files in ./posts, one per article; the file name is the URL slug
// (posts/rental-income-tax-kenya.md -> /guides/rental-income-tax-kenya). Each starts with a small header:
//
//   ---
//   title: The article's headline
//   description: One or two sentences for Google and link previews (about 150 characters)
//   date: 2026-12-13
//   updated: 2026-12-13            (optional: set when the facts are re-checked)
//   product: property-management   (the Milik app it leads to; see APPS in ../config.js)
//   draft: true                    (optional: kept off the site until removed)
//   ---
//
// Then the article in Markdown. Read once at build time; the site never fetches articles at run time.
import { marked } from "marked";

const files = import.meta.glob("./posts/*.md", { query: "?raw", import: "default", eager: true });

const parseHeader = (raw) => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  if (!match) return { meta: {}, body: raw };
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0) meta[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return { meta, body: raw.slice(match[0].length) };
};

// Heading HTML as plain text for the contents list (React escapes it again, so entities must be decoded).
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const plainText = (html) => html.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);

// Headings get ids so the contents list and shared links can jump to a section.
const slugify = (html) => plainText(html).toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const toArticle = (path, raw) => {
  const slug = path.replace(/^.*\/(.+)\.md$/, "$1");
  const { meta, body } = parseHeader(raw);
  const contents = [];
  const renderer = new marked.Renderer();
  renderer.heading = function heading({ tokens, depth }) {
    const text = this.parser.parseInline(tokens);
    const id = slugify(text);
    if (depth === 2) contents.push({ id, text: plainText(text) });
    return `<h${depth} id="${id}">${text}</h${depth}>\n`;
  };
  // Tables scroll on their own on a phone instead of widening the page.
  renderer.table = function table(token) {
    return `<div class="tblWrap">${marked.Renderer.prototype.table.call(this, token)}</div>`;
  };
  const html = marked.parse(body, { renderer, gfm: true });
  const words = body.split(/\s+/).filter(Boolean).length;
  return {
    slug,
    title: meta.title || slug,
    description: meta.description || "",
    date: meta.date || "",
    updated: meta.updated || meta.date || "",
    product: meta.product || "",
    draft: meta.draft === "true",
    minutes: Math.max(1, Math.round(words / 220)),
    contents,
    html,
  };
};

export const POSTS = Object.entries(files)
  .map(([path, raw]) => toArticle(path, raw))
  // drafts show while running the site locally (npm run dev), never on the live site
  .filter((p) => !p.draft || import.meta.env.DEV || import.meta.env.VITE_BLOG_DRAFTS === "1")
  .sort((a, b) => (a.date < b.date ? 1 : -1));

export const postBySlug = Object.fromEntries(POSTS.map((p) => [p.slug, p]));

export const formatDate = (ymd) =>
  ymd ? new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";
