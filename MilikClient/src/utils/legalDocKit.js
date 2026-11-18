// A separate print engine for FORMAL / LEGAL documents — Offer Letters, Lease Agreements, Sale
// Agreements and the like — as opposed to printKitCore.js's business-document style (invoices, receipts,
// statements: colored header bar, party "cards", a dashboard-style table). Those two kinds of documents
// have different jobs: a receipt is read once and filed; an Offer Letter or Agreement is a document a
// buyer signs and a lawyer (or a court) may read later, so it has to look like a typeset legal letter —
// letterhead, reference and date, addressee block, subject line, numbered/flowing body paragraphs, a
// plain black-and-white schedule table where one is needed, and a proper signature block — not a UI
// screenshot. No Milik branding appears on the page itself (only a small "computer-generated" line,
// the same convention a law firm's own document-management system would use).
//
// Reuses printKitCore.js's pure, already-proven helpers (HTML escaping, date/amount formatting, company
// detail resolution) — only the VISUAL LAYOUT is new.
import { escapeHtml, formatDate, formatDateTime, amountInWords, getCompanyDetails } from "./printKitCore";
import { openPrintWindow, writeAndPrint } from "./printKit";

const CSS = `
  * { box-sizing: border-box; }
  @page { size: A4; margin: 22mm 20mm; }
  body { margin: 0; background: #fff; color: #1a1a1a; font-family: Georgia, "Times New Roman", Times, serif; font-size: 12.5px; line-height: 1.65; }
  .page { max-width: 760px; margin: 0 auto; padding: 14mm 4mm; }
  .letterhead { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; border-bottom: 1.5px solid #1a1a1a; padding-bottom: 10px; margin-bottom: 18px; }
  .lh-left { display: flex; align-items: center; gap: 10px; }
  .lh-logo { height: 42px; width: 42px; object-fit: contain; }
  .lh-name { font-size: 16px; font-weight: 700; letter-spacing: .02em; }
  .lh-sub { font-size: 10.5px; color: #444; margin-top: 2px; }
  .lh-right { text-align: right; font-size: 10.5px; color: #333; white-space: nowrap; }
  .lh-right b { display: block; font-size: 11px; }
  .meta-row { display: flex; justify-content: space-between; font-size: 11.5px; margin-bottom: 18px; }
  .recipient { margin-bottom: 18px; }
  .recipient .name { font-weight: 700; }
  .recipient .line { font-size: 11.5px; color: #333; }
  .subject { font-weight: 700; text-decoration: underline; margin-bottom: 16px; }
  .body p { margin: 0 0 12px; text-align: left; }
  .body .label { font-weight: 700; }
  table.schedule { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 11.5px; }
  table.schedule th, table.schedule td { border: 1px solid #333; padding: 6px 10px; }
  table.schedule th { background: #f2f2f2; text-align: left; font-weight: 700; }
  table.schedule td.num, table.schedule th.num { text-align: right; font-variant-numeric: tabular-nums; }
  table.schedule tr.total td { font-weight: 700; border-top: 2px solid #1a1a1a; }
  .words { font-style: italic; margin: 4px 0 14px; font-size: 11.5px; }
  .sign-section { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; margin-top: 40px; page-break-inside: avoid; }
  .sign-block .line { border-top: 1px solid #1a1a1a; margin-top: 34px; padding-top: 4px; font-size: 11px; }
  .sign-block .name { font-weight: 700; }
  .sign-block .role { color: #444; font-size: 10.5px; }
  .footer { margin-top: 40px; border-top: 1px solid #ccc; padding-top: 6px; font-size: 9px; color: #888; text-align: center; }
`;

// Splits plain text on blank lines into <p> paragraphs — real typeset paragraphs, not a single
// white-space:pre-line blob, so a multi-paragraph body reads like an actual letter.
const paragraphsHtml = (text) =>
  String(text || "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`)
    .join("");

const scheduleTableHtml = (table) => {
  if (!table || !table.rows?.length) return "";
  const cols = table.columns || [];
  const head = cols.map((c) => `<th class="${c.align === "right" ? "num" : ""}">${escapeHtml(c.label)}</th>`).join("");
  const body = table.rows.map((row) => `<tr>${cols.map((c) => `<td class="${c.align === "right" ? "num" : ""}">${escapeHtml(typeof c.value === "function" ? c.value(row) : row?.[c.key] ?? "")}</td>`).join("")}</tr>`).join("");
  const totalRow = table.totalRow
    ? `<tr class="total">${table.totalRow.map((v, i) => `<td class="${cols[i]?.align === "right" ? "num" : ""}">${escapeHtml(v)}</td>`).join("")}</tr>`
    : "";
  return `<table class="schedule"><thead><tr>${head}</tr></thead><tbody>${body}${totalRow}</tbody></table>`;
};

/**
 * Builds the HTML for a formal / legal document.
 * spec: {
 *   company, docTitle ("OFFER LETTER"), docNumber, date,
 *   recipient: { name, lines: [] },
 *   subject,                              RE: line, already the full text
 *   bodyBefore, bodyAfter: string,        plain text, blank-line-separated paragraphs
 *   table: { columns, rows, totalRow },   optional schedule (e.g. itemized charges)
 *   amountWords: { amount, currency },    optional "amount in words" line, placed after the table
 *   signatures: [{ label, name, role }],  e.g. company signatory + buyer counter-signature
 *   footerNote,
 * }
 */
export const legalDocumentHtml = (spec) => {
  const { company, docTitle = "Document", docNumber = "", date, recipient = null, subject = "", bodyBefore = "", bodyAfter = "", table = null, amountWords = null, signatures = [], footerNote = "" } = spec;
  const co = getCompanyDetails(company);
  const dateStr = date ? formatDate(date) : formatDate(new Date());

  const recipientHtml = recipient
    ? `<div class="recipient">
        ${recipient.name ? `<div class="name">${escapeHtml(recipient.name)}</div>` : ""}
        ${(recipient.lines || []).filter(Boolean).map((l) => `<div class="line">${escapeHtml(l)}</div>`).join("")}
      </div>`
    : "";

  const wordsHtml = amountWords ? `<div class="words">${escapeHtml(amountInWords(amountWords.amount, amountWords.currency || co.currency))}</div>` : "";

  const sigHtml = signatures.length
    ? `<div class="sign-section">${signatures.map((s) => `
        <div class="sign-block">
          ${s.label ? `<div>${escapeHtml(s.label)}</div>` : ""}
          <div class="line">
            <div class="name">${escapeHtml(s.name || "")}</div>
            ${s.role ? `<div class="role">${escapeHtml(s.role)}</div>` : ""}
          </div>
        </div>`).join("")}</div>`
    : "";

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(docTitle)}${docNumber ? ` ${escapeHtml(docNumber)}` : ""}</title>
<style>${CSS}</style>
</head>
<body>
  <div class="page">
    <div class="letterhead">
      <div class="lh-left">
        ${co.logo ? `<img class="lh-logo" src="${escapeHtml(co.logo)}" alt="" />` : ""}
        <div>
          <div class="lh-name">${escapeHtml(co.name).toUpperCase()}</div>
          ${co.address ? `<div class="lh-sub">${escapeHtml(co.address)}</div>` : ""}
          ${co.contact ? `<div class="lh-sub">${escapeHtml(co.contact)}</div>` : ""}
        </div>
      </div>
      <div class="lh-right">
        <b>${escapeHtml(docTitle).toUpperCase()}</b>
        ${docNumber ? `Ref: ${escapeHtml(docNumber)}` : ""}
      </div>
    </div>

    <div class="meta-row">
      <div></div>
      <div>${escapeHtml(dateStr)}</div>
    </div>

    ${recipientHtml}
    ${subject ? `<div class="subject">${escapeHtml(subject)}</div>` : ""}

    <div class="body">
      ${paragraphsHtml(bodyBefore)}
      ${scheduleTableHtml(table)}
      ${wordsHtml}
      ${paragraphsHtml(bodyAfter)}
    </div>

    ${sigHtml}

    <div class="footer">
      This is a computer-generated document${docNumber ? ` — ${escapeHtml(docNumber)}` : ""} — printed ${escapeHtml(formatDateTime(new Date()))}
      ${footerNote ? ` · ${escapeHtml(footerNote)}` : ""}
    </div>
  </div>
</body>
</html>`;
};

export const printLegalDocument = (spec) => {
  const win = openPrintWindow(spec.win, "width=900,height=1150");
  return win ? writeAndPrint(win, legalDocumentHtml(spec)) : null;
};
