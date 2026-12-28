// Runs after `vite build`: writes every public website page as finished HTML, so Google, link previews
// and slow phones get the real content straight away. These pages carry their own styles and do NOT load the
// app: that was 1.2 MB of code no website visitor needs. The app loads only for someone already signed in
// who opens the home page; "Sign in" and every other app address open dist/index.html as before.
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
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transform } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const ssrDir = join(root, "dist-ssr");
const SITE = "https://milikproperty.com";

const shell = readFileSync(join(dist, "index.html"), "utf8");
if (!shell.includes('<div id="root"></div>')) throw new Error("dist/index.html has no empty #root: was it already prerendered?");

const { render, wireDemoForm, startTracking, TRACKING, PAGES } = await import(pathToFileURL(join(ssrDir, "entry-server.js")).href);

// vite lists which files each page needs
const manifest = JSON.parse(readFileSync(join(dist, ".vite", "manifest.json"), "utf8"));
const assetsFor = (pageFile) => {
  const css = new Set();
  const js = new Set();
  const seen = new Set();
  const walk = (key) => {
    const entry = manifest[key];
    if (!entry || seen.has(key)) return;
    seen.add(key);
    js.add(`/${entry.file}`);
    (entry.css || []).forEach((f) => css.add(`/${f}`));
    (entry.imports || []).forEach(walk);
  };
  walk(pageFile);
  return { css: [...css], js: [...js] };
};

const minify = async (code, loader) => (await transform(code, { loader, minify: true })).code.trim();

// The app's own files, exactly as vite put them in the shell. They come out of the website pages.
const APP_TAG = /\s*<(?:script type="module"[^>]*src="[^"]+"[^>]*><\/script>|link rel="(?:modulepreload|stylesheet)"[^>]*>)/g;
const appTags = shell.match(APP_TAG) || [];
const attr = (tag, name) => tag.match(new RegExp(`${name}="([^"]+)"`))?.[1];
const appCss = appTags.filter((x) => x.includes('rel="stylesheet"') && attr(x, "href").startsWith("/assets/")).map((x) => attr(x, "href"));
const appJs = appTags.filter((x) => x.includes("<script")).map((x) => attr(x, "src"));
if (!appJs.length || !appCss.length) throw new Error("dist/index.html: could not find the app's script and styles");

// Website styles, written into each page so it needs no second trip before anything shows. Tailwind's
// reset comes along because the pages were designed on top of it.
const siteCssFiles = assetsFor("src/site/pages/Home.jsx").css.filter((f) => !appCss.includes(f));
const reset = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/preflight.css"), "utf8").replace(/--theme\(([^,]+),\s*/g, "var($1, ");
const siteCss = await minify([
  `@layer base { ${reset} }`,
  "html { scroll-behavior: smooth; } body { background: #fff; overflow-x: hidden; } thead th { white-space: nowrap; }",
  // one page fades into the next instead of blinking white
  "@view-transition { navigation: auto; } ::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation-duration: .18s; }",
  "@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } @view-transition { navigation: none; } }",
  ...siteCssFiles.map((f) => readFileSync(join(dist, f), "utf8")),
].join("\n"), "css");
const fontFile = (name) => siteCss.match(new RegExp(`/assets/${name}-[^")]+\\.woff2`))?.[0];
const FONTS = [fontFile("archivo"), fontFile("inter")];
if (FONTS.some((f) => !f)) throw new Error("the website fonts are missing from its stylesheet");

// Going to the sign-in page: fetch the app as soon as a finger or pointer is on the link.
const login = assetsFor("src/pages/Login/Login.jsx");
const signInFiles = { js: [...new Set([...appJs, ...login.js])], css: [...new Set([...appCss, ...login.css])] };
const warmSignIn = await minify(`(() => {
  const warm = (e) => {
    if (!e.target.closest || !e.target.closest('a[href="/login"]')) return;
    ["pointerover", "focusin"].forEach((n) => document.removeEventListener(n, warm));
    const add = (rel, href, as) => { const l = document.createElement("link"); l.rel = rel; l.href = href; l.crossOrigin = ""; if (as) l.as = as; document.head.append(l); };
    ${JSON.stringify(signInFiles.js)}.forEach((f) => add("modulepreload", f));
    ${JSON.stringify(signInFiles.css)}.forEach((f) => add("preload", f, "style"));
  };
  ["pointerover", "focusin"].forEach((n) => document.addEventListener(n, warm, { passive: true }));
})()`, "js");

// Chrome and Edge get the next page ready while the finger is still on its link. Other browsers ignore this.
const speculation = JSON.stringify({ prerender: [{
  where: { and: [{ href_matches: "/*" }, { not: { href_matches: ["/", "/login*", "/privacy*", "/api/*", "/uploads/*"] } }] },
  eagerness: "moderate",
}] });

// A signed-in user opening the home page goes on to the app: swap the website for it, styles first.
const openApp = await minify(`(() => {
  try { if (!localStorage.getItem("milik_token")) return; } catch (e) { return; }
  document.getElementById("prerender").remove();
  const add = (tag, props) => new Promise((done) => { const el = Object.assign(document.createElement(tag), props); el.onload = el.onerror = done; document.head.append(el); });
  Promise.all(${JSON.stringify(appCss)}.map((href) => add("link", { rel: "stylesheet", href, crossOrigin: "" })))
    .then(() => ${JSON.stringify(appJs)}.forEach((src) => add("script", { type: "module", src, crossOrigin: "" })));
})()`, "js");
// Every page: where the visitor came from, and (after they allow it) the ad tags. See src/site/tracking.js.
const runTracking = await minify(`(${startTracking.toString()})(${JSON.stringify(TRACKING)})`, "js");
const tracked = Object.entries(TRACKING).filter(([, v]) => v).map(([k]) => k);
console.log(tracked.length ? `website tracking on: ${tracked.join(", ")}` : "website tracking: no ad or analytics IDs set (visit source only)");
const runDemoForm = await minify(`(${wireDemoForm.toString()})(document.querySelector("form[data-demo]"))`, "js");

const escapeForScript = (code) => code.replace(/<\//g, "<\\/");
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

  let out = shell.replace(APP_TAG, "")
    .replace(/\s*<noscript>[\s\S]*?<\/noscript>/, "")
    .replace(/\s*<link rel="preconnect"[^>]*>/g, "")
    .replace(/<!--[\s\S]*?-->\s*/g, "")
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(head.title)}</title>`);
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
  if (page.noindex) out = setMeta(out, "name", "robots", "noindex,follow");
  const links = [
    `<link rel="canonical" href="${url}" />`,
    ...FONTS.map((f) => `<link rel="preload" as="font" type="font/woff2" href="${f}" crossorigin />`),
    `<style>${siteCss}</style>`,
    `<script type="speculationrules">${speculation}</script>`,
  ];
  out = out.replace("</head>", `  ${links.join("\n    ")}\n  </head>`);
  const scripts = [page.path === "/" && openApp, html.includes("data-demo") && runDemoForm, runTracking, warmSignIn]
    .filter(Boolean).map((code) => `<script>${escapeForScript(code)}</script>`).join("");
  out = out.replace('<div id="root"></div>', () => `<div id="prerender">${html}</div>\n    <div id="root"></div>\n    ${scripts}`);
  if (/<script[^>]*src=|rel="stylesheet"/.test(out)) throw new Error(`${page.path} still loads something before it can show`);

  const file = page.path === "/" ? join(dist, "home.html") : join(dist, `${page.path.slice(1)}.html`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, out);
  written += 1;
}

const today = new Date().toISOString().slice(0, 10);
const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...PAGES.filter((p) => !p.noindex).map((p) => `  <url><loc>${SITE}${p.path}</loc><lastmod>${p.lastmod || today}</lastmod><changefreq>${p.changefreq}</changefreq><priority>${p.priority}</priority></url>`),
  `  <url><loc>${SITE}/privacy-policy</loc><lastmod>${today}</lastmod><changefreq>yearly</changefreq><priority>0.3</priority></url>`,
  "</urlset>",
  "",
].join("\n");
writeFileSync(join(dist, "sitemap.xml"), sitemap);

if (existsSync(ssrDir)) rmSync(ssrDir, { recursive: true, force: true });
console.log(`prerendered ${written} website pages, sitemap has ${PAGES.filter((p) => !p.noindex).length + 1} URLs`);
