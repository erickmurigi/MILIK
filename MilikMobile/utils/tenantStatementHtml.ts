// The tenant statement as a printable A4 page: the same rows, opening balance and totals the
// statement screen shows for the chosen period. Rendered to PDF on the phone (utils/pdfActions).
import { fmtMoney, fmtDate } from './pmsFormat';
import { MILIK_STAMP_LOGO } from './milikStampLogo';

export type StatementLine = {
  date: Date;
  ref: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
};

export type StatementDoc = {
  companyName: string;
  logoUrl?: string | null;
  tenantName: string;
  tenantCode?: string;
  unitLabel?: string;
  periodLabel: string;
  opening: number;
  hasOpening: boolean;
  rows: StatementLine[];
  totalCharged: number;
  totalPaid: number;
  closing: number;
};

const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const amt = (n: number) => (n > 0.009 ? fmtMoney(n) : '');
const bal = (n: number) => `${fmtMoney(Math.abs(n))}${n > 0.009 ? ' DR' : n < -0.009 ? ' CR' : ''}`;

export const buildTenantStatementHtml = (d: StatementDoc): string => {
  const body = [
    d.hasOpening
      ? `<tr class="bf"><td></td><td>Balance brought forward</td><td></td><td></td><td class="n">${bal(d.opening)}</td></tr>`
      : '',
    ...d.rows.map((r) => `<tr>
      <td class="dt">${esc(fmtDate(r.date))}</td>
      <td>${esc(r.description)}${r.ref ? `<span class="ref">${esc(r.ref)}</span>` : ''}</td>
      <td class="n">${amt(r.debit)}</td>
      <td class="n">${amt(r.credit)}</td>
      <td class="n b">${bal(r.balance)}</td>
    </tr>`),
  ].join('');

  const empty = !d.rows.length && !d.hasOpening
    ? '<tr><td colspan="5" class="empty">No transactions in this period</td></tr>' : '';

  return `<!DOCTYPE html><html><head><meta charset="utf-8" />
<style>
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, Roboto, "Segoe UI", Arial, sans-serif; color: #10221C; font-size: 11px; margin: 0; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #0B3B2E; padding-bottom: 10px; }
  .co { display: flex; align-items: center; gap: 10px; }
  .co img { height: 46px; max-width: 120px; object-fit: contain; }
  .co b { font-size: 16px; }
  .title { text-align: right; }
  .title h1 { margin: 0; font-size: 18px; letter-spacing: .5px; color: #0B3B2E; }
  .title span { color: #4B5D55; }
  .meta { display: flex; justify-content: space-between; margin: 12px 0; gap: 16px; }
  .meta div { border-left: 3px solid #F85A00; padding-left: 8px; }
  .meta small { display: block; color: #4B5D55; text-transform: uppercase; font-size: 9px; letter-spacing: .6px; }
  .meta b { font-size: 12px; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #0B3B2E; color: #fff; text-align: left; font-size: 9.5px; text-transform: uppercase; letter-spacing: .6px; padding: 6px; }
  td { padding: 5px 6px; border-bottom: 1px solid #D9E1DC; vertical-align: top; }
  tr { page-break-inside: avoid; }
  .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .b { font-weight: 700; }
  .dt { white-space: nowrap; }
  .ref { display: block; color: #4B5D55; font-size: 9.5px; }
  .bf td { background: #F4F6F2; font-style: italic; }
  .empty { text-align: center; color: #4B5D55; padding: 18px; }
  .sum { margin-top: 12px; margin-left: auto; width: 55%; border: 1px solid #D9E1DC; }
  .sum div { display: flex; justify-content: space-between; padding: 6px 10px; border-bottom: 1px solid #D9E1DC; }
  .sum div:last-child { border-bottom: 0; background: #0B3B2E; color: #fff; font-weight: 700; font-size: 12px; }
  .foot { margin-top: 18px; padding-top: 8px; border-top: 1px solid #D9E1DC; display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; color: #4B5D55; font-size: 9.5px; page-break-inside: avoid; }
  /* The same "Powered by Milik" stamp as every web and server printout (MilikApi/utils/printKitCore.js) */
  .pb { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 3px; padding: 5px 11px 6px; border: 1px solid #d5dfda; border-radius: 8px; background: #fff; flex: none; }
  .pb span { font-size: 6.5px; letter-spacing: .22em; text-transform: uppercase; color: #64748b; line-height: 1; }
  .pb img { height: 17px; width: auto; display: block; }
</style></head><body>
  <div class="top">
    <div class="co">${d.logoUrl ? `<img src="${esc(d.logoUrl)}" />` : ''}<b>${esc(d.companyName)}</b></div>
    <div class="title"><h1>TENANT STATEMENT</h1><span>${esc(d.periodLabel)}</span></div>
  </div>
  <div class="meta">
    <div><small>Tenant</small><b>${esc(d.tenantName)}</b>${d.tenantCode ? ` · ${esc(d.tenantCode)}` : ''}</div>
    ${d.unitLabel ? `<div><small>Unit</small><b>${esc(d.unitLabel)}</b></div>` : ''}
    <div><small>Balance</small><b>KES ${bal(d.closing)}</b></div>
  </div>
  <table>
    <thead><tr><th>Date</th><th>Description</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead>
    <tbody>${body}${empty}</tbody>
  </table>
  <div class="sum">
    ${d.hasOpening ? `<div><span>Opening balance</span><span>KES ${bal(d.opening)}</span></div>` : ''}
    <div><span>Invoiced</span><span>KES ${fmtMoney(d.totalCharged)}</span></div>
    <div><span>Received</span><span>KES ${fmtMoney(d.totalPaid)}</span></div>
    <div><span>Balance${d.closing > 0.009 ? ' owing' : d.closing < -0.009 ? ' in credit' : ''}</span><span>KES ${bal(d.closing)}</span></div>
  </div>
  <div class="foot">
    <span>DR = amount owed by the tenant · CR = tenant in credit · Generated ${esc(fmtDate(new Date()))}</span>
    <div class="pb"><span>Powered by</span><img src="${MILIK_STAMP_LOGO}" alt="Milik" /></div>
  </div>
</body></html>`;
};
