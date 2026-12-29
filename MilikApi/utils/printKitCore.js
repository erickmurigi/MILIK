// Shared print engine, PURE part (no window / DOM), so the very same code renders the browser printouts and the server PDFs.
// THIS FILE EXISTS TWICE and must stay identical: MilikClient/src/utils/printKitCore.js and MilikApi/utils/printKitCore.js
// (an API test compares them). Edit one, copy to the other.
//
//   documentPageHtml(spec)   customer documents: invoices, receipts, vouchers, statements (A4 portrait)
//   listPageHtml(spec)       lists and reports (A4 landscape)
//
// Rules: every dynamic value is HTML-escaped; a logo is used only when it is an http(s) or data:image URL.

import { MILIK_STAMP_LOGO } from "./printKitLogo.js";
import { INTER_WOFF2 } from "./printKitFont.js";

export const BRAND = { green: "#0B3B2E", orange: "#F85A00", ink: "#111827", muted: "#6b7280", line: "#e5e7eb", gold: "#0B3B2E" }; // gold kept as an alias (older custom printouts) — it is the brand green now

export const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Text placed inside a CSS string: quotes and backslashes escaped, and < > written as CSS escapes, so a company name can never
// close the <style> tag.
const cssString = (value) => String(value ?? "").replace(/[\\"]/g, "\\$&").replace(/[\r\n]+/g, " ").replace(/</g, "\\3C ").replace(/>/g, "\\3E ");

export const formatDateTime = (value = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-KE", { day: "2-digit", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

export const formatDate = (value) => {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

export const formatMoney = (value, { decimals = 2 } = {}) =>
  Number(value || 0).toLocaleString("en-KE", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

// ── amount in words (invoices, receipts, vouchers) ─────────────────────────────────────────────────────────────────────
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const SCALES = ["", " Thousand", " Million", " Billion", " Trillion"];

const belowThousand = (n) => {
  const parts = [];
  if (n >= 100) { parts.push(`${ONES[Math.floor(n / 100)]} Hundred`); n %= 100; if (n) parts.push("and"); }
  if (n >= 20) { parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "")); } else if (n > 0) parts.push(ONES[n]);
  return parts.join(" ");
};

const integerToWords = (n) => {
  if (n === 0) return "Zero";
  const groups = [];
  let scale = 0;
  while (n > 0 && scale < SCALES.length) {
    const chunk = n % 1000;
    if (chunk) groups.unshift(`${belowThousand(chunk)}${SCALES[scale]}`);
    n = Math.floor(n / 1000);
    scale += 1;
  }
  return groups.join(", ").replace(/, (?=[^,]*$)/, " ").replace(/\s+and\s+and\s+/g, " and ");
};

const CURRENCY_WORDS = {
  KES: ["Kenya Shillings", "Cents"], KSH: ["Kenya Shillings", "Cents"], USD: ["US Dollars", "Cents"], EUR: ["Euros", "Cents"],
  GBP: ["Pounds Sterling", "Pence"], UGX: ["Uganda Shillings", "Cents"], TZS: ["Tanzania Shillings", "Cents"],
};

/** 1250.5 -> "Kenya Shillings One Thousand Two Hundred and Fifty and Fifty Cents Only". */
export const amountInWords = (amount, currency = "KES") => {
  const value = Math.abs(Number(amount || 0));
  if (!Number.isFinite(value)) return "";
  const [major, minor] = CURRENCY_WORDS[String(currency).toUpperCase()] || [String(currency).toUpperCase(), "Cents"];
  const whole = Math.floor(value);
  const cents = Math.round((value - whole) * 100);
  return `${major} ${integerToWords(whole)}${cents ? ` and ${integerToWords(cents)} ${minor}` : ""} Only`;
};

// ── company identity ────────────────────────────────────────────────────────────────────────────────────────────────────
export const getCompanyDetails = (company = {}) => {
  const logo = typeof company?.logo === "string" ? company.logo.trim() : "";
  const town = company?.town || company?.city || "";
  const postal = company?.postalAddress || company?.address || company?.location || "";
  return {
    name: company?.companyName || company?.name || "MILIK",
    logo: /^(https?:\/\/|data:image\/)/i.test(logo) ? logo : "",
    address: [postal, company?.roadStreet, town].filter((v, i, all) => v && all.indexOf(v) === i).join(", "),
    contact: [
      company?.phone || company?.phoneNo || company?.phoneNumber || company?.mobile || company?.contactPhone || "",
      company?.email || company?.companyEmail || company?.contactEmail || "",
      company?.website || "",
    ].filter(Boolean).join("  ·  "),
    ids: [
      company?.taxPIN ? `PIN: ${company.taxPIN}` : "",
      company?.taxExemptCode ? `VAT Exempt Cert: ${company.taxExemptCode}` : "",
      company?.registrationNo ? `Reg. No: ${company.registrationNo}` : "",
    ].filter(Boolean).join("  ·  "),
    currency: company?.baseCurrency || "KES",
  };
};


// ── shared building blocks ──────────────────────────────────────────────────────────────────────────────────────────────
/** The "Powered by Milik" stamp at the foot of every printout. */
export const poweredByHtml = () => `
  <div class="pb" aria-label="Powered by Milik">
    <span class="pb-label">Powered by</span>
    <img class="pb-logo" src="${MILIK_STAMP_LOGO}" alt="Milik" />
  </div>`;

const statusTag = (status) => status?.label ? `<span class="tag tag-${escapeHtml(status.tone || "neutral")}">${escapeHtml(status.label)}</span>` : "";

/** Letterhead: company on the left; document type, status and key facts on the right; one green rule underneath. */
export const letterheadHtml = (company, { kicker = "", title = "", subtitle = "", meta = [], status = null, compact = false, printed = true } = {}) => {
  const d = getCompanyDetails(company);
  return `
    <header class="lh${compact ? " lh-compact" : ""}">
      <div class="lh-brand">
        ${d.logo
          ? `<img src="${escapeHtml(d.logo)}" alt="" class="lh-logo" />`
          : `<div class="lh-mark">${escapeHtml(d.name.slice(0, 1).toUpperCase())}</div>`}
        <div class="lh-co">
          <div class="lh-name">${escapeHtml(d.name)}</div>
          ${d.address ? `<div class="lh-line">${escapeHtml(d.address)}</div>` : ""}
          ${d.contact ? `<div class="lh-line">${escapeHtml(d.contact)}</div>` : ""}
          ${d.ids ? `<div class="lh-line lh-ids">${escapeHtml(d.ids)}</div>` : ""}
        </div>
      </div>
      <div class="lh-doc">
        ${kicker ? `<div class="lh-kicker">${escapeHtml(kicker)}</div>` : ""}
        <div class="lh-title">${escapeHtml(title)}</div>
        ${subtitle ? `<div class="lh-sub">${escapeHtml(subtitle)}</div>` : ""}
        ${meta.length ? `<table class="lh-meta">${meta.map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join("")}</table>` : ""}
        ${statusTag(status)}
        ${printed ? `<div class="lh-printed">Printed ${escapeHtml(formatDateTime())}</div>` : ""}
      </div>
    </header>
    <div class="lh-rule"></div>`;
};

export const footerHtml = (company, { left = "", right = "" } = {}) => `
  <footer class="foot">
    <div class="foot-text">
      <span>${escapeHtml(left || getCompanyDetails(company).name)}</span>
      ${right ? `<span>${escapeHtml(right)}</span>` : ""}
    </div>
    ${poweredByHtml()}
  </footer>`;

export const BASE_CSS = `
  @font-face { font-family: "Inter"; src: url("${INTER_WOFF2}") format("woff2"); font-weight: 400 700; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: "Inter", "Segoe UI", Arial, Helvetica, sans-serif; color: ${BRAND.ink}; background: #fff; padding: 30px 34px 22px; font-size: 10px; line-height: 1.45; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  img { max-width: 100%; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }

  /* Letterhead */
  .lh { display: flex; justify-content: space-between; align-items: flex-start; gap: 32px; }
  .lh-brand { display: flex; align-items: flex-start; gap: 14px; min-width: 0; }
  .lh-logo { max-height: 58px; max-width: 160px; object-fit: contain; }
  .lh-mark { width: 46px; height: 46px; flex: none; background: ${BRAND.green}; color: #fff; font-size: 22px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
  .lh-name { font-size: 15px; font-weight: 700; color: ${BRAND.green}; line-height: 1.2; margin-bottom: 3px; }
  .lh-line { font-size: 9px; color: #4b5563; line-height: 1.55; }
  .lh-ids { color: ${BRAND.muted}; }
  .lh-doc { text-align: right; flex: none; max-width: 48%; display: flex; flex-direction: column; align-items: flex-end; }
  .lh-kicker { font-size: 8px; font-weight: 600; letter-spacing: .18em; text-transform: uppercase; color: ${BRAND.muted}; margin-bottom: 2px; }
  .lh-title { font-size: 24px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: ${BRAND.green}; line-height: 1.05; }
  .lh-compact .lh-title { font-size: 17px; letter-spacing: 0; text-transform: none; color: ${BRAND.ink}; }
  .lh-sub { font-size: 9.5px; color: #4b5563; margin-top: 3px; }
  /* table.lh-meta so a custom printout's own th/td rules can never box the letterhead facts */
  table.lh-meta { width: auto; border-collapse: collapse; margin-top: 8px; }
  table.lh-meta th, table.lh-meta td { border: 0; background: none; text-transform: none; letter-spacing: 0; vertical-align: baseline; }
  table.lh-meta th { font-size: 9px; font-weight: 400; color: ${BRAND.muted}; text-align: right; padding: 1.5px 12px 1.5px 0; }
  table.lh-meta td { font-size: 10px; font-weight: 600; color: ${BRAND.ink}; text-align: right; padding: 1.5px 0; white-space: nowrap; }
  .lh-printed { font-size: 8.5px; color: #9ca3af; margin-top: 6px; }
  .lh-rule { height: 2px; background: ${BRAND.green}; margin: 16px 0 18px; }

  /* Status tag: square, outlined, reads in black and white too */
  .tag { display: inline-block; margin-top: 8px; padding: 3px 9px; border: 1.5px solid currentColor; font-size: 8.5px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }
  .tag-success { color: #15803d; } .tag-warning { color: #c2410c; } .tag-danger { color: #b91c1c; } .tag-neutral { color: #4b5563; } .tag-info { color: #1d4ed8; }

  /* Footer and the Powered by Milik stamp */
  .foot { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; margin-top: 26px; padding-top: 9px; border-top: 1px solid ${BRAND.line}; page-break-inside: avoid; }
  .foot-text { display: flex; flex-direction: column; gap: 2px; font-size: 8.5px; color: #9ca3af; }
  .pb { display: inline-flex; align-items: center; gap: 7px; flex: none; }
  .pb-label { font-size: 7px; letter-spacing: .16em; text-transform: uppercase; color: #9ca3af; }
  .pb-logo { height: 15px; width: auto; display: block; }
`;

/** A complete HTML page from a body and its styles. */
export const wrapPage = ({ title, css = "", body, pageCss = "" }) => `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title || "Document")}</title>
  <style>${BASE_CSS}${css}${pageCss}</style>
</head>
<body>${body}</body>
</html>`;

export const pageBoxCss = ({ size = "A4", margin = "12mm 13mm 15mm", left = "" } = {}) => `
  @media print {
    body { padding: 0; }
    @page { size: ${size}; margin: ${margin};
      @bottom-left { content: "${cssString(left)}"; font: 7.5px "Inter", Arial, sans-serif; color: #9ca3af; }
      @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 7.5px "Inter", Arial, sans-serif; color: #9ca3af; }
    }
  }`;

// Money/date/number columns shrink to their content and never wrap; text columns share the rest of the width.
// numShare: each money column gets an even share of the page (capped), so spare width goes to names and descriptions.
const colAttrs = (col, numShare = 0) => {
  const narrow = col.label === "#" || col.narrow;
  const cls = [col.align === "right" ? "num" : "", col.label === "#" ? "idx" : "", narrow ? "fit" : ""].filter(Boolean).join(" ");
  const width = col.width || (col.align === "right" && numShare ? `${numShare}%` : "");
  const style = width ? ` style="width:${escapeHtml(width)}"` : "";
  return { cls, style };
};
const numShareFor = (columns) => { const n = columns.filter((c) => c.align === "right" && !c.width).length; return n ? Math.min(12, Math.floor(56 / n)) : 0; };

// ── transactional documents ─────────────────────────────────────────────────────────────────────────────────────────────
const DOC_CSS = `
  .label { font-size: 8px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: ${BRAND.muted}; margin-bottom: 4px; }
  .parties { display: grid; gap: 28px; margin-bottom: 20px; }
  .party .who { font-size: 11.5px; font-weight: 700; color: ${BRAND.ink}; margin-bottom: 1px; }
  .party .line { font-size: 9.5px; color: #374151; line-height: 1.55; }
  .kv { display: flex; justify-content: space-between; gap: 12px; font-size: 9.5px; padding: 1.5px 0; }
  .kv span { color: ${BRAND.muted}; } .kv b { font-weight: 600; text-align: right; }

  table.items { width: 100%; border-collapse: collapse; margin-bottom: 4px; font-size: 10px; }
  table.items thead th { color: ${BRAND.green}; text-align: left; padding: 0 8px 6px; font-size: 8px; font-weight: 700; text-transform: uppercase; letter-spacing: .12em; border-bottom: 1.5px solid ${BRAND.green}; }
  table.items td { padding: 7px 8px; border-bottom: 1px solid ${BRAND.line}; vertical-align: top; }
  table.items th:first-child, table.items td:first-child { padding-left: 0; }
  table.items th:last-child, table.items td:last-child { padding-right: 0; }
  table.items .fit { width: 1%; white-space: nowrap; }
  table.items thead th.num { text-align: right; } table.items td.num, table.items th.num { padding-left: 16px; }
  table.items td.idx { color: #9ca3af; }
  table.items td .sub { display: block; font-size: 8.5px; color: ${BRAND.muted}; margin-top: 1px; }
  table.items tr { page-break-inside: avoid; }

  .lower { display: grid; grid-template-columns: 1fr 250px; gap: 36px; align-items: start; margin-top: 14px; page-break-inside: avoid; }
  .totals .row { display: flex; justify-content: space-between; gap: 12px; padding: 5px 0; font-size: 10px; border-bottom: 1px solid ${BRAND.line}; font-variant-numeric: tabular-nums; }
  .totals .row span { color: #4b5563; } .totals .row b { font-weight: 600; }
  .totals .row.strong { font-weight: 700; border-bottom: 1.5px solid ${BRAND.ink}; } .totals .row.strong span { color: ${BRAND.ink}; font-weight: 700; } .totals .row.strong b { font-weight: 700; }
  .totals .row.hero { margin-top: 6px; padding: 9px 10px; background: ${BRAND.green}; color: #fff; border-bottom: 0; align-items: baseline; }
  .totals .row.hero span { color: #fff; font-size: 9px; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; }
  .totals .row.hero b { font-size: 15px; font-weight: 700; }
  .totals .row.neg b { color: #b91c1c; } .totals .row.pos b { color: #15803d; }
  .words { margin-top: 7px; font-size: 9px; color: #4b5563; line-height: 1.5; text-align: right; }
  .words i { font-style: normal; font-weight: 600; color: ${BRAND.ink}; }
  .intro { font-size: 10.5px; color: ${BRAND.ink}; line-height: 1.6; margin-bottom: 16px; white-space: pre-line; }
  .notes { font-size: 9.5px; color: #374151; }
  .notes .block { margin-bottom: 12px; }
  .notes .block.pay { border: 1px solid ${BRAND.line}; border-left: 3px solid ${BRAND.green}; padding: 8px 12px; }
  .notes .block.pay p { font-size: 10px; color: ${BRAND.ink}; font-weight: 600; }
  .notes p, .notes li { margin-bottom: 2px; white-space: pre-line; } .notes ul { margin-left: 14px; }

  .sigs { display: grid; grid-auto-flow: column; grid-auto-columns: 220px; gap: 40px; margin: 34px 0 6px; align-items: end; page-break-inside: avoid; }
  .sig { border-top: 1px solid #9ca3af; padding-top: 5px; font-size: 8.5px; color: ${BRAND.muted}; text-transform: uppercase; letter-spacing: .1em; }
  .sig b { display: block; color: ${BRAND.ink}; font-size: 10px; margin-bottom: 1px; text-transform: none; letter-spacing: 0; }
  .stampbox { width: 120px; height: 64px; border: 1px dashed #c4ccc8; display: flex; align-items: center; justify-content: center; font-size: 7.5px; letter-spacing: .14em; text-transform: uppercase; color: #b4beb9; flex: none; }
  .watermark { position: fixed; top: 40%; left: 0; right: 0; text-align: center; font-size: 110px; font-weight: 700; letter-spacing: .1em; color: rgba(11,59,46,.05); transform: rotate(-22deg); pointer-events: none; z-index: 0; }
  .watermark.danger { color: rgba(185,28,28,.07); }
  .sec { position: relative; z-index: 1; }
`;

// colIndex picks the cell out of an array row; rowIndex is handed to value(row, rowIndex) like the list
// table does, so a "#" column written as (r, i) => i + 1 numbers rows instead of printing NaN
const cellText = (col, row, colIndex, rowIndex) => {
  const raw = Array.isArray(row) ? row[colIndex] : typeof col.value === "function" ? col.value(row, rowIndex) : row?.[col.key];
  return raw ?? "";
};

/**
 * Print a customer-facing document (invoice, receipt, payment voucher, statement, quotation...).
 * spec: { company, docType, docNumber, status, watermark, meta, intro, parties, details, table, totals, amountWords,
 *         notes: [{ heading, text | items, pay: true }], signatures, stamp, footerNote, preparedBy }
 */
// notes with one of these headings are payment instructions and get the boxed "How to pay" panel
const PAY_HEADING = /^(how to pay|payment|payment instructions|pay to|remit to)$/i;

export const documentPageHtml = (spec) => {
  const { company, docType = "Document", docNumber = "", status = null, watermark = "", meta = [], intro = "", parties = [], details = null, table = null, totals = [], amountWords = null, notes = [], signatures = [], stamp = false, footerNote = "", preparedBy = "" } = spec;
  const co = getCompanyDetails(company);
  const numberLabel = `${docType} no.`;
  const metaRows = docNumber ? [[numberLabel, docNumber], ...meta] : meta;

  const cols = [];
  parties.slice(0, 3).forEach((p) => cols.push(`
    <div class="party">
      <div class="label">${escapeHtml(p.heading)}</div>
      ${p.name ? `<div class="who">${escapeHtml(p.name)}</div>` : ""}
      ${(p.lines || []).filter(Boolean).map((line) => `<div class="line">${escapeHtml(line)}</div>`).join("")}
    </div>`));
  const detailRows = Array.isArray(details) ? details : details?.rows || [];
  if (detailRows.length) {
    cols.push(`
    <div class="party">
      <div class="label">${escapeHtml(Array.isArray(details) ? "Details" : details.heading || "Details")}</div>
      ${detailRows.filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `<div class="kv"><span>${escapeHtml(k)}</span><b>${escapeHtml(v)}</b></div>`).join("")}
    </div>`);
  }
  const partiesHtml = cols.length ? `<div class="parties" style="grid-template-columns:repeat(${Math.min(cols.length, 3)},1fr)">${cols.join("")}</div>` : "";

  let tableHtml = "";
  if (table) {
    const tcols = table.columns || [];
    const share = numShareFor(tcols);
    const head = tcols.map((c) => { const a = colAttrs(c, share); return `<th class="${a.cls}"${a.style}>${escapeHtml(c.label)}</th>`; }).join("");
    const body = (table.rows || []).map((row, rowIndex) => `<tr>${tcols.map((c, i) => {
      const sub = typeof c.sub === "function" ? c.sub(row) : "";
      return `<td class="${colAttrs(c).cls}">${escapeHtml(cellText(c, row, i, rowIndex))}${sub ? `<span class="sub">${escapeHtml(sub)}</span>` : ""}</td>`;
    }).join("")}</tr>`).join("");
    tableHtml = `<table class="items"><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${Math.max(tcols.length, 1)}" style="text-align:center;color:#9ca3af;padding:18px">${escapeHtml(table.empty || "No items")}</td></tr>`}</tbody></table>`;
  }

  const wordsHtml = amountWords ? `<div class="words">${escapeHtml("Amount in words: ")}<i>${escapeHtml(amountInWords(amountWords.amount, amountWords.currency || co.currency))}</i></div>` : "";
  const totalsHtml = totals.length || wordsHtml
    ? `<div><div class="totals">${totals.map((t) => `<div class="row ${t.hero ? "hero" : t.strong ? "strong" : ""} ${t.tone || ""}"><span>${escapeHtml(t.label)}</span><b>${escapeHtml(t.value)}</b></div>`).join("")}</div>${wordsHtml}</div>`
    : "";
  const notesHtml = notes.length
    ? `<div class="notes">${notes.map((n) => `<div class="block${n.pay || PAY_HEADING.test(n.heading || "") ? " pay" : ""}">${n.heading ? `<div class="label">${escapeHtml(n.heading)}</div>` : ""}${n.text ? `<p>${escapeHtml(n.text)}</p>` : ""}${n.items?.length ? `<ul>${n.items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>` : ""}</div>`).join("")}</div>`
    : "<div></div>";

  const sigsHtml = signatures.length || stamp
    ? `<div class="sigs">${signatures.map((s) => `<div class="sig"><b>${escapeHtml(s.name || " ")}</b>${escapeHtml(s.label)}</div>`).join("")}${stamp ? `<div class="stampbox">Company stamp</div>` : ""}</div>`
    : "";

  const generated = `Computer-generated ${docType.toLowerCase()} · printed ${formatDateTime()}${preparedBy ? ` by ${preparedBy}` : ""}`;
  const body = `
    ${watermark ? `<div class="watermark ${watermark === "VOID" || watermark === "CANCELLED" ? "danger" : ""}">${escapeHtml(watermark)}</div>` : ""}
    <div class="sec">
      ${letterheadHtml(company, { title: docType, status, meta: metaRows, printed: false })}
      ${intro ? `<div class="intro">${escapeHtml(intro)}</div>` : ""}
      ${partiesHtml}
      ${tableHtml}
      ${totalsHtml || notesHtml !== "<div></div>" ? `<div class="lower">${notesHtml}${totalsHtml || "<div></div>"}</div>` : ""}
      ${sigsHtml}
      ${footerHtml(company, { left: footerNote || `${co.name}${docNumber ? ` · ${docNumber}` : ""}`, right: generated })}
    </div>`;

  return wrapPage({
    title: `${docType} ${docNumber}`.trim(),
    css: DOC_CSS,
    body,
    pageCss: pageBoxCss({ size: "A4", left: `${co.name}${docNumber ? ` · ${docNumber}` : ""}` }),
  });
};

// ── lists and reports ───────────────────────────────────────────────────────────────────────────────────────────────────
const LIST_CSS = `
  .filters { display: flex; flex-wrap: wrap; gap: 4px 22px; align-items: baseline; font-size: 9px; color: ${BRAND.muted}; margin: -6px 0 14px; }
  .filters b { color: ${BRAND.ink}; font-weight: 600; margin-left: 5px; }
  .filters .printed { margin-left: auto; color: #9ca3af; }
  .kpis { display: flex; flex-wrap: wrap; margin-bottom: 16px; border-bottom: 1px solid ${BRAND.line}; }
  /* each figure carries its own top rule, so a strip that wraps to a second line stays ruled and aligned */
  .kpi { flex: 0 0 auto; min-width: 104px; padding: 8px 22px 8px 16px; border-top: 1px solid ${BRAND.line}; border-right: 1px solid ${BRAND.line}; }
  .kpi:first-child { padding-left: 0; } .kpi:last-child { border-right: 0; }
  .kpi-label { font-size: 8px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: ${BRAND.muted}; }
  .kpi-value { font-size: 14px; font-weight: 700; color: ${BRAND.ink}; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .kpi-value.neg { color: #b91c1c; } .kpi-value.pos { color: #15803d; }
  .summary { font-size: 10px; font-weight: 600; color: #374151; margin-bottom: 12px; }

  table.list { width: 100%; border-collapse: collapse; font-size: 9.5px; }
  table.list thead { display: table-header-group; }
  table.list tfoot { display: table-footer-group; }
  table.list tr { page-break-inside: avoid; }
  table.list tbody.keep { break-inside: avoid; page-break-inside: avoid; }
  table.list tr.grp { break-after: avoid; page-break-after: avoid; }
  table.list thead th { color: ${BRAND.green}; padding: 0 8px 6px; font-size: 7.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .12em; text-align: left; border-bottom: 1.5px solid ${BRAND.green}; vertical-align: bottom; }
  table.list .fit { width: 1%; white-space: nowrap; }
  table.list thead th.num { text-align: right; } table.list td.num, table.list th.num { padding-left: 14px; }
  table.list tbody td { padding: 5px 8px; border-bottom: 1px solid #eef0f2; vertical-align: top; color: #1f2937; }
  table.list th:first-child, table.list td:first-child { padding-left: 2px; }
  table.list th:last-child, table.list td:last-child { padding-right: 2px; }
  table.list tbody tr.alt td { background: #fafbfa; }
  table.list td.idx { color: #9ca3af; }
  table.list td.neg { color: #b91c1c; } table.list td.pos { color: #15803d; } table.list td.muted { color: #9ca3af; }
  table.list td.bold { font-weight: 700; }
  table.list tr.grp td { padding: 12px 2px 4px; font-weight: 700; color: ${BRAND.green}; text-transform: uppercase; letter-spacing: .1em; font-size: 9px; border-bottom: 1px solid ${BRAND.green}; background: none; }
  table.list tr.grp td span { font-weight: 500; color: ${BRAND.muted}; text-transform: none; letter-spacing: 0; margin-left: 10px; }
  table.list tr.sub td { font-weight: 700; background: #f4f7f5; border-top: 1px solid #9ca3af; border-bottom: 0; }
  table.list tbody + tbody tr.grp td { padding-top: 16px; }
  table.list .empty-cell { text-align: center; color: #9ca3af; padding: 22px; }
  table.list tfoot td { padding: 7px 8px; font-weight: 700; font-size: 10px; color: ${BRAND.ink}; border-top: 1.5px solid ${BRAND.ink}; border-bottom: 3px double ${BRAND.ink}; }
  table.list tfoot td:first-child { padding-left: 2px; } table.list tfoot td:last-child { padding-right: 2px; }
  h3.sec-h { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .14em; color: ${BRAND.green}; margin: 20px 0 8px; }
  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; align-items: start; }
  .notes-list { margin-top: 12px; font-size: 9px; color: ${BRAND.muted}; }
  .notes-list p { margin-bottom: 2px; }
  .sigs { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 30px; margin: 36px 0 4px; page-break-inside: avoid; }
  .sig { border-top: 1px solid #9ca3af; padding-top: 5px; font-size: 8.5px; color: ${BRAND.muted}; text-transform: uppercase; letter-spacing: .1em; }
`;

// Automatic grouping: rows are split by groupBy(row) (first-seen order kept), each group gets a heading with its count
// and, when columns carry sum(row), its own subtotal row. Columns with sum also get a grand total when no totalsRow is given.
const plural = (n, [one, many]) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
// A subtotal / total row: the label spans the text columns up to the first summed column, then each column's sum.
const sumRowHtml = (columns, rows, label) => {
  const first = columns.findIndex((c) => typeof c.sum === "function");
  const lead = columns[0]?.label === "#" ? 1 : 0;
  const cells = lead ? ["<td></td>"] : [];
  cells.push(`<td colspan="${Math.max(first - lead, 1)}">${escapeHtml(label)}</td>`);
  columns.forEach((col, i) => {
    if (i < Math.max(first, lead + 1)) return;
    if (typeof col.sum !== "function") { cells.push("<td></td>"); return; }
    const total = rows.reduce((sum, r) => sum + (Number(col.sum(r)) || 0), 0);
    cells.push(`<td class="num">${escapeHtml(typeof col.format === "function" ? col.format(total) : formatMoney(total))}</td>`);
  });
  return cells.join("");
};

export const groupRows = (rows, groupBy, { columns = [], noun = ["record", "records"], subtotals = true } = {}) => {
  const groups = new Map();
  for (const row of rows) {
    const key = String(groupBy(row) ?? "").trim() || "Not assigned";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const hasSums = columns.some((c) => typeof c.sum === "function");
  const out = [];
  for (const [label, list] of groups) {
    out.push({ __group: label, meta: plural(list.length, noun) }, ...list);
    if (subtotals && hasSums && groups.size > 1) out.push({ __sumrow: true, label: `Subtotal · ${label}`, rows: list });
  }
  return out;
};

const buildTableHtml = ({ columns = [], rows = [], totalsRow = null, noun = ["record", "records"], groupNoun = ["group", "groups"] }) => {
  const share = numShareFor(columns);
  const span = Math.max(columns.length, 1);
  const headerCells = columns.map((col) => { const a = colAttrs(col, share); return `<th class="${a.cls}"${a.style}>${escapeHtml(col.label)}</th>`; }).join("");

  // each group is its own <tbody>, so a short group is kept on one page and a long one breaks cleanly
  const bodies = [];
  let current = [];
  let currentSize = 0;
  const flush = () => { if (current.length) bodies.push(`<tbody class="${currentSize <= 14 ? "keep" : ""}">${current.join("")}</tbody>`); current = []; currentSize = 0; };
  let dataIndex = 0;
  for (const row of rows) {
    if (row?.__group !== undefined) {
      flush();
      dataIndex = 0;
      current.push(`<tr class="grp"><td colspan="${span}">${escapeHtml(row.__group)}${row.meta ? `<span>${escapeHtml(row.meta)}</span>` : ""}</td></tr>`);
      continue;
    }
    if (row?.__sumrow) { current.push(`<tr class="sub">${sumRowHtml(columns, row.rows, row.label)}</tr>`); continue; }
    if (row?.__subtotal) {
      current.push(`<tr class="sub">${columns.map((col, i) => `<td class="${colAttrs(col).cls}">${escapeHtml(row.__subtotal[i] ?? "")}</td>`).join("")}</tr>`);
      continue;
    }
    const idx = dataIndex++;
    currentSize += 1;
    const cells = columns.map((col) => {
      const raw = typeof col.value === "function" ? col.value(row, idx) : row?.[col.key];
      const tone = typeof col.tone === "function" ? col.tone(row) : "";
      const cls = [colAttrs(col).cls, tone, col.bold ? "bold" : ""].filter(Boolean).join(" ");
      return `<td class="${cls}">${escapeHtml(raw ?? "-")}</td>`;
    }).join("");
    current.push(`<tr class="${idx % 2 === 1 ? "alt" : ""}">${cells}</tr>`);
  }
  flush();

  const dataRows = rows.filter((r) => r?.__group === undefined && !r?.__subtotal && !r?.__sumrow);
  const dataCount = dataRows.length;
  const groupCount = rows.filter((r) => r?.__group !== undefined).length;
  const countLabel = `${plural(dataCount, noun)}${groupCount > 1 ? ` in ${plural(groupCount, groupNoun)}` : ""}`;
  const hasSums = columns.some((c) => typeof c.sum === "function");
  const foot = totalsRow === false
    ? ""
    : totalsRow
    ? `<tfoot><tr>${columns.map((col, i) => `<td class="${colAttrs(col).cls}">${escapeHtml(totalsRow[i] ?? "")}</td>`).join("")}</tr></tfoot>`
    : dataCount > 0 && hasSums
      ? `<tfoot><tr>${sumRowHtml(columns, dataRows, `Total · ${countLabel}`)}</tr></tfoot>`
      : dataCount > 0
        ? `<tfoot><tr><td colspan="${span}">${escapeHtml(countLabel)}</td></tr></tfoot>`
        : "";

  return `
    <table class="list">
      <thead><tr>${headerCells}</tr></thead>
      ${bodies.join("") || `<tbody><tr><td colspan="${span}" class="empty-cell">No records found</td></tr></tbody>`}
      ${foot}
    </table>`;
};

/**
 * spec: { title, subtitle, company, columns, rows, summary, summaryItems: [[label, value, tone?]], filters: [[label, value]], printedBy,
 *         totalsRow, notes: [], signatures: [{label, name}], orientation, kicker, sections,
 *         groupBy(row) -> group label (e.g. the property), noun: ["tenant", "tenants"], groupNoun: ["property", "properties"], subtotals }
 * Columns: { label, value(row, i), align: "right", narrow, width, tone(row), bold, sum(row) -> number, format(n) }.
 * Columns with sum() get group subtotals and a grand total automatically.
 */
export const listPageHtml = ({
  title, subtitle = "", company = {}, columns = [], rows = [], summary = "", summaryItems = [], filters = [], printedBy = "", totalsRow = null, groupBy = null, noun = ["record", "records"], groupNoun = ["group", "groups"], subtotals = true,
  notes = [], signatures = [], orientation = "landscape", kicker = "Report", sections = [],
}) => {
  const name = getCompanyDetails(company).name;
  const sectionHtml = (sec) => `<div class="sec-block"><h3 class="sec-h">${escapeHtml(sec.heading || "")}</h3>${buildTableHtml({ columns: sec.columns || [], rows: sec.rows || [], totalsRow: sec.totalsRow || false })}</div>`;
  const sectionsHtml = [];
  for (let i = 0; i < sections.length; i += 1) {
    if (sections[i].half && sections[i + 1]?.half) { sectionsHtml.push(`<div class="two-col">${sectionHtml(sections[i])}${sectionHtml(sections[i + 1])}</div>`); i += 1; } else sectionsHtml.push(sectionHtml(sections[i]));
  }
  const printed = `Printed ${formatDateTime()}${printedBy ? ` by ${printedBy}` : ""}`;
  const filtersHtml = `<div class="filters">${filters.filter(([, v]) => v).map(([l, v]) => `<span>${escapeHtml(l)}<b>${escapeHtml(v)}</b></span>`).join("")}<span class="printed">${escapeHtml(printed)}</span></div>`;
  const body = `
    ${letterheadHtml(company, { kicker, title, subtitle, compact: true, printed: false })}
    ${filtersHtml}
    ${summary ? `<div class="summary">${escapeHtml(summary)}</div>` : ""}
    ${summaryItems.length ? `<div class="kpis">${summaryItems.map(([label, value, tone]) => `<div class="kpi"><div class="kpi-label">${escapeHtml(label)}</div><div class="kpi-value ${escapeHtml(tone || "")}">${escapeHtml(value)}</div></div>`).join("")}</div>` : ""}
    ${columns.length ? buildTableHtml({ columns, rows: typeof groupBy === "function" ? groupRows(rows, groupBy, { columns, noun, subtotals }) : rows, totalsRow, noun, groupNoun }) : ""}
    ${sectionsHtml.join("")}
    ${notes.length ? `<div class="notes-list">${notes.map((n) => `<p>${escapeHtml(n)}</p>`).join("")}</div>` : ""}
    ${signatures.length ? `<div class="sigs">${signatures.map((s) => `<div class="sig">${escapeHtml(s.label)}${s.name ? ` — ${escapeHtml(s.name)}` : ""}</div>`).join("")}</div>` : ""}
    ${footerHtml(company, { left: name, right: "Confidential report" })}`;
  return wrapPage({ title: title || "Report", css: LIST_CSS, body, pageCss: pageBoxCss({ size: orientation === "portrait" ? "A4" : "A4 landscape", left: `${name} · ${title || "Report"}` }) });
};
