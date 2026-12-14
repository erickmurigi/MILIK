// Runs after `vite build`: writes every public website page as finished HTML, so Google, link previews
// and slow phones get the real content without running JavaScript. The app takes over once it loads.
//
//   dist/home.html             the home page
//   dist/pricing.html, dist/products/<slug>.html, dist/guides/<slug>.html ... one file per page
//   dist/index.html            left as the plain app shell, still served for every other URL
//   dist/sitemap.xml           every page above, rebuilt each time
//
// Fail-safe by design: index.html stays the app shell, so a server that hasn't been told about the page
// files (public/.htaccess.website, public/_redirects) keeps serving the app exactly as before.
//
// Needs the server bundle from `vite build --ssr src/site/entry-server.jsx --outDir dist-ssr`.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const ssrDir = join(root, "dist-ssr");
const SITE = "https://milikproperty.com";

const shell = readFileSync(join(dist, "index.html"), "utf8");
if (!shell.includes('<div id="root"></div>')) throw new Error("dist/index.html has no empty #root: was it already prerendered?");

const { render, PAGES } = await import(pathToFileURL(join(ssrDir, "entry-server.js")).href);

// The website's stylesheet and page code are split into chunks the app loads lazily; the static page
// links them up front so it is styled before any JavaScript runs.
const manifest = JSON.parse(readFileSync(join(dist, ".vite", "manifest.json"), "utf8"));
const assetsFor = (pageFile) => {
  const css = new Set();
  const js = new Set();
  const walk = (key, top) => {
    const entry = manifest[key];
    if (!entry) return;
    if (top) js.add(entry.file);
    (entry.css || []).forEach((f) => css.add(f));
    (entry.imports || []).forEach((k) => walk(k, false));
  };
  walk(pageFile, true);
  return { css: [...css], js: [...js] };
};
const PAGE_FILE = {
  "/": "src/site/pages/Home.jsx",
  "/pricing": "src/site/pages/Pricing.jsx",
  "/contact": "src/site/pages/Contact.jsx",
  "/guides": "src/site/pages/Blog.jsx",
};
const pageFileFor = (path) =>
  PAGE_FILE[path]
  || (path.startsWith("/products/") && "src/site/pages/Product.jsx")
  || (path.startsWith("/solutions/") && "src/site/pages/Solution.jsx")
  || (path.startsWith("/guides/") && "src/site/pages/BlogPost.jsx");

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const setMeta = (html, attr, key, value) => {
  const re = new RegExp(`(<meta\\s+${attr}="${key}"\\s+content=")[^"]*(")`);
  return re.test(html) ? html.replace(re, `$1${esc(value)}$2`) : html.replace("</head>", `  <meta ${attr}="${key}" content="${esc(value)}" />\n  </head>`);
};

let written = 0;
for (const page of PAGES) {
  const { html, head } = render(page.path);
  if (!head?.title) throw new Error(`${page.path} rendered no title: is it a real page?`);
  const url = `${SITE}${page.path === "/" ? "/" : page.path}`;
  const { css, js } = assetsFor(pageFileFor(page.path));

  let out = shell.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(head.title)}</title>`);
  // index.html spreads some meta tags over several lines; collapse them so they can be matched
  out = out.replace(/<meta\s+([a-z]+)="([^"]+)"\s+content="([^"]*)"\s*\/>/g, '<meta $1="$2" content="$3" />');
  if (head.description) {
    out = setMeta(out, "name", "description", head.description);
    out = setMeta(out, "property", "og:description", head.description);
    out = setMeta(out, "name", "twitter:description", head.description);
  }
  out = setMeta(out, "property", "og:title", head.title);
  out = setMeta(out, "name", "twitter:title", head.title);
  out = setMeta(out, "property", "og:url", url);
  const links = [
    `<link rel="canonical" href="${url}" />`,
    ...css.map((f) => `<link rel="stylesheet" href="/${f}" />`),
    ...js.map((f) => `<link rel="modulepreload" href="/${f}" />`),
    // the app stays hidden behind the static copy until the live page replaces it (site/SiteLayout.jsx)
    "<style>#prerender ~ #root { display: none; }</style>",
  ];
  out = out.replace("</head>", `  ${links.join("\n    ")}\n  </head>`);
  // A signed-in user opening the home page is sent on to the app, so they shouldn't see the website first.
  const signedInSkip = page.path === "/"
    ? `<script>try{if(localStorage.getItem("milik_token"))document.getElementById("prerender").remove()}catch(e){}</script>`
    : "";
  out = out.replace('<div id="root"></div>', `<div id="prerender">${html}</div>${signedInSkip}\n    <div id="root"></div>`);

  const file = page.path === "/" ? join(dist, "home.html") : join(dist, `${page.path.slice(1)}.html`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, out);
  written += 1;
}

const today = new Date().toISOString().slice(0, 10);
const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...PAGES.map((p) => `  <url><loc>${SITE}${p.path}</loc><lastmod>${p.lastmod || today}</lastmod><changefreq>${p.changefreq}</changefreq><priority>${p.priority}</priority></url>`),
  `  <url><loc>${SITE}/privacy-policy</loc><lastmod>${today}</lastmod><changefreq>yearly</changefreq><priority>0.3</priority></url>`,
  "</urlset>",
  "",
].join("\n");
writeFileSync(join(dist, "sitemap.xml"), sitemap);

if (existsSync(ssrDir)) rmSync(ssrDir, { recursive: true, force: true });
console.log(`prerendered ${written} website pages, sitemap has ${PAGES.length + 1} URLs`);
