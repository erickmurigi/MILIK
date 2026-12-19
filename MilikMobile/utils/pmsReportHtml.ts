// A PMS report as a printable A4 page, in the same style as the tenant statement
// (utils/tenantStatementHtml.ts) and the web's printTabularList: header, summary figures,
// optional notes, then one or more tables with a totals row. Rendered to PDF on the phone
// (utils/pdfActions shareHtmlPdf / printHtml).
import { fmtDate } from './pmsFormat';
import { MILIK_STAMP_LOGO } from './milikStampLogo';

export type ReportCell = string | number | { text: string | number; tone?: 'pos' | 'neg'; bold?: boolean };
export type ReportColumn = { label: string; align?: 'right' };
// Rows grouped under a band (e.g. one per property) with an optional subtotal row.
export type ReportGroup = { name: string; meta?: string; rows: ReportCell[][]; subtotal?: string[] };
export type ReportTable = {
  heading?: string; columns: ReportColumn[]; rows?: ReportCell[][]; groups?: ReportGroup[]; totals?: string[]; empty?: string;
};

export type ReportDoc = {
  companyName: string;
  logoUrl?: string | null;
  title: string;
  subtitle?: string;
  filters?: [string, string][];
  summary?: [string, string][];
  notes?: string[];
  tables: ReportTable[];
};

const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const cell = (c: ReportCell, col?: ReportColumn) => {
  const o = typeof c === 'object' ? c : { text: c };
  const cls = [col?.align === 'right' ? 'n' : '', o.tone ?? '', o.bold ? 'b' : ''].filter(Boolean).join(' ');
  return `<td${cls ? ` class="${cls}"` : ''}>${esc(o.text)}</td>`;
};

const table = (t: ReportTable) => {
  const n = t.columns.length;
  const row = (r: ReportCell[], cls = '') => `<tr${cls ? ` class="${cls}"` : ''}>${r.map((c, i) => cell(c, t.columns[i])).join('')}</tr>`;
  const body = t.groups
    ? t.groups.map((g) => [
      `<tr class="g"><td colspan="${n}">${esc(g.name)}${g.meta ? `<span>${esc(g.meta)}</span>` : ''}</td></tr>`,
      ...g.rows.map((r) => row(r)),
      g.subtotal ? row(g.subtotal, 'st') : '',
    ].join('')).join('')
    : (t.rows ?? []).map((r) => row(r)).join('');
  return `
  ${t.heading ? `<h2>${esc(t.heading)}</h2>` : ''}
  <table>
    <thead><tr>${t.columns.map((c) => `<th${c.align === 'right' ? ' class="n"' : ''}>${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${body || `<tr><td colspan="${n}" class="empty">${esc(t.empty || 'No data for the selected filters')}</td></tr>`}</tbody>
    ${t.totals && body ? `<tfoot><tr>${t.totals.map((v, i) => `<td${t.columns[i]?.align === 'right' ? ' class="n"' : ''}>${esc(v)}</td>`).join('')}</tr></tfoot>` : ''}
  </table>`;
};

export const buildPmsReportHtml = (d: ReportDoc): string => `<!DOCTYPE html><html><head><meta charset="utf-8" />
<style>
  @page { size: A4; margin: 12mm 10mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, Roboto, "Segoe UI", Arial, sans-serif; color: #10221C; font-size: 10px; margin: 0; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #0B3B2E; padding-bottom: 10px; }
  .co { display: flex; align-items: center; gap: 10px; }
  .co img { height: 42px; max-width: 120px; object-fit: contain; }
  .co b { font-size: 15px; }
  .title { text-align: right; }
  .title h1 { margin: 0; font-size: 16px; letter-spacing: .5px; color: #0B3B2E; text-transform: uppercase; }
  .title span { color: #4B5D55; }
  .filters { margin: 10px 0 0; color: #4B5D55; }
  .filters b { color: #10221C; }
  .sum { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
  .sum div { flex: 1 1 22%; border-left: 3px solid #F85A00; padding: 2px 8px; }
  .sum small { display: block; color: #4B5D55; text-transform: uppercase; font-size: 8.5px; letter-spacing: .6px; }
  .sum b { font-size: 12px; font-variant-numeric: tabular-nums; }
  .notes { margin: 0 0 12px; padding: 0; list-style: none; }
  .notes li { border-left: 3px solid #0B3B2E; background: #F4F6F2; padding: 5px 8px; margin-bottom: 4px; line-height: 1.45; }
  h2 { font-size: 10.5px; text-transform: uppercase; letter-spacing: .8px; color: #0B3B2E; margin: 14px 0 6px; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #0B3B2E; color: #fff; text-align: left; font-size: 8.5px; text-transform: uppercase; letter-spacing: .5px; padding: 5px; }
  td { padding: 4px 5px; border-bottom: 1px solid #D9E1DC; vertical-align: top; }
  tr { page-break-inside: avoid; }
  tfoot td { font-weight: 800; background: #F4F6F2; border-top: 2px solid #0B3B2E; }
  .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .b { font-weight: 700; }
  .g td { background: #EAF2EE; font-weight: 800; color: #0B3B2E; text-transform: uppercase; letter-spacing: .4px; }
  .g span { margin-left: 8px; font-weight: 600; color: #4B5D55; text-transform: none; letter-spacing: 0; }
  .st td { font-weight: 700; background: #F8FAFC; }
  .pos { color: #047857; font-weight: 700; }
  .neg { color: #B91C1C; font-weight: 700; }
  .empty { text-align: center; color: #4B5D55; padding: 16px; }
  .foot { margin-top: 18px; padding-top: 8px; border-top: 1px solid #D9E1DC; display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; color: #4B5D55; font-size: 9px; page-break-inside: avoid; }
  /* The same "Powered by Milik" stamp as every web and server printout (MilikApi/utils/printKitCore.js) */
  .pb { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 3px; padding: 5px 11px 6px; border: 1px solid #d5dfda; border-radius: 8px; background: #fff; flex: none; }
  .pb span { font-size: 6.5px; letter-spacing: .22em; text-transform: uppercase; color: #64748b; line-height: 1; }
  .pb img { height: 17px; width: auto; display: block; }
</style></head><body>
  <div class="top">
    <div class="co">${d.logoUrl ? `<img src="${esc(d.logoUrl)}" />` : ''}<b>${esc(d.companyName)}</b></div>
    <div class="title"><h1>${esc(d.title)}</h1>${d.subtitle ? `<span>${esc(d.subtitle)}</span>` : ''}</div>
  </div>
  ${d.filters?.length ? `<div class="filters">${d.filters.map(([k, v]) => `<b>${esc(k)}:</b> ${esc(v)}`).join(' &nbsp;·&nbsp; ')}</div>` : ''}
  ${d.summary?.length ? `<div class="sum">${d.summary.map(([k, v]) => `<div><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
  ${d.notes?.length ? `<ul class="notes">${d.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
  ${d.tables.map(table).join('')}
  <div class="foot">
    <span>Generated ${esc(fmtDate(new Date()))}</span>
    <div class="pb"><span>Powered by</span><img src="${MILIK_STAMP_LOGO}" alt="Milik" /></div>
  </div>
</body></html>`;
