// The till receipt as HTML for expo-print — a port of the web's MilikClient/src/utils/posReceipt.js (receiptHtml),
// with the same layout and the same Receipt Settings: header / footer lines, VAT per rate, cashier name and
// 80mm / 58mm roll paper. Pure TypeScript (no React Native) so MilikApi/modules/inventory/mobileTill.test.js can check it.
import type { EtimsInfo, PosSettings, SaleDoc } from './pos';

export const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const esc = escapeHtml;

const fmt = (n: unknown): string => {
  const v = Number(n || 0);
  const safe = Number.isFinite(v) ? v : 0;
  const [int, dec] = Math.abs(safe).toFixed(2).split('.');
  return `${safe < 0 ? '-' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${dec}`;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "29 Dec 2026, 03:15 pm" (by hand, so every phone prints the same). */
export const receiptDate = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(h % 12 || 12)}:${two(d.getMinutes())} ${h < 12 ? 'am' : 'pm'}`;
};

export type ReceiptCompany = {
  companyName?: string; name?: string; phone?: string; phoneNo?: string; phoneNumber?: string; mobile?: string;
  email?: string; companyEmail?: string; taxPIN?: string;
  postalAddress?: string; address?: string; location?: string; roadStreet?: string; town?: string; city?: string;
  physicalAddress?: string;
} | null | undefined;

// Same company identity as the web's getCompanyDetails (name + address), laid out for roll paper.
const companyAddress = (c: NonNullable<ReceiptCompany>) => {
  const postal = c.postalAddress || c.address || c.location || '';
  const town = c.town || c.city || '';
  return [postal, c.roadStreet, town].filter((v, i, all) => v && all.indexOf(v) === i).join(', ');
};

// KRA eTIMS block: the CU invoice number, signature and QR once KRA has signed the sale; "pending" until then.
const kraHtml = (etims: EtimsInfo, qrSvg: string): string => {
  if (!etims || etims.status === 'cancelled') return '';
  if (etims.status !== 'sent') {
    return `<hr><div class="section center"><span class="label">KRA:</span> ${etims.status === 'failed' ? 'not sent yet' : 'pending'}<br><span class="text-muted">Reprint from Sales History once sent</span></div>`;
  }
  return `<hr>
  <div class="section kra">
    <div class="center bold">KRA eTIMS</div>
    ${etims.invoiceNumber ? `<div><span class="label">CU invoice no:</span> ${esc(etims.invoiceNumber)}</div>` : ''}
    ${etims.receiptSignature ? `<div class="wrap"><span class="label">Signature:</span> ${esc(etims.receiptSignature)}</div>` : ''}
    ${etims.internalData ? `<div class="wrap"><span class="label">Internal data:</span> ${esc(etims.internalData)}</div>` : ''}
    ${qrSvg ? `<div class="qr">${qrSvg}</div>` : ''}
  </div>`;
};

export type ReceiptContext = { locationName?: string; tillName?: string; settings?: PosSettings | null };
export type ReceiptKra = { etims?: EtimsInfo; qrSvg?: string } | null | undefined;

/** Roll width in points for expo-print (1 mm = 72 / 25.4 pt). */
export const receiptWidthPt = (settings?: PosSettings | null): number => Math.round(((String(settings?.receiptPaper) === '58' ? 58 : 80) * 72) / 25.4);
/** A page tall enough for the whole receipt (a roll has no page breaks). */
export const receiptHeightPt = (sale: SaleDoc, settings?: PosSettings | null, kra?: ReceiptKra): number => {
  const st = settings || {};
  const lines = sale.lines?.length || 0;
  const disc = (sale.lines || []).filter((l) => Number(l.discount || 0) > 0).length;
  // S/N rows wrap: about three serials a row on 58mm, four on 80mm
  const perRow = String(st.receiptPaper) === '58' ? 3 : 4;
  const sn = (sale.lines || []).reduce((n, l) => n + (l.serials?.length ? Math.ceil(l.serials.length / perRow) : 0), 0);
  const extra = String(st.receiptHeader || '').split(/\r?\n/).length + String(st.receiptFooter ?? '').split(/\r?\n/).length;
  const hasKra = (kra?.etims || sale.etims)?.status === 'sent';
  return Math.round(380 + (lines + disc) * 30 + sn * 16 + (sale.payments?.length || 0) * 16 + extra * 14 + (hasKra ? 160 : 0));
};

export function buildReceiptHtml(sale: SaleDoc, company: ReceiptCompany = {}, ctx: ReceiptContext = {}, kra: ReceiptKra = null): string {
  const c = company || {};
  const bizPhone = esc(c.phone || c.phoneNo || c.phoneNumber || c.mobile || '');
  const bizEmail = esc(c.email || c.companyEmail || '');
  const bizName = esc(c.companyName || c.name || 'POS Terminal');
  const bizAddress = esc(companyAddress(c) || c.physicalAddress || '');
  const bizPin = esc(c.taxPIN || '');

  const st = ctx.settings || {};
  const narrow = String(st.receiptPaper) === '58';
  const headerLines = String(st.receiptHeader || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(esc);
  const footerLines = String(st.receiptFooter ?? 'Thank you for your business!').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(esc);
  const receiptNo = esc(sale.receiptNumber || '');
  const saleDate = receiptDate(sale.createdAt);
  const cashier = st.showCashierName === false ? '' : esc(sale.cashier?.name || sale.cashier?.fullName || '');
  const loc = sale.location && typeof sale.location === 'object' ? sale.location.name : '';
  const locName = esc(loc || ctx.locationName || '');
  const sess = sale.session && typeof sale.session === 'object' ? sale.session : null;
  const tillRef = sess?.till && typeof sess.till === 'object' ? sess.till.name : '';
  const tillName = esc(tillRef || ctx.tillName || '');
  const custName = esc(sale.customerName || '');
  const custPhone = esc(sale.customerPhone || '');
  const custPin = esc(sale.customerPin || '');
  const saleNotes = esc(sale.notes || '');

  const lines = sale.lines ?? [];
  const payments = sale.payments ?? [];

  const linesHtml = lines.map((l) => {
    const hasDisc = Number(l.discount || 0) > 0;
    const discLine = hasDisc
      ? `<tr class="disc-row">
             <td colspan="2" class="indent text-muted">Discount</td>
             <td class="r text-muted">-${fmt(Number(l.discount) * Number(l.qty))}</td>
           </tr>`
      : '';
    // serial-tracked: the units sold, under the item (warranty)
    // dual-SIM phones carry IMEI 2 alongside (serials2, same order): "IMEI: 3569… / 3569…"
    const dual = !!l.serials2?.some(Boolean);
    const snLine = l.serials?.length
      ? `<tr class="sn-row"><td colspan="3" class="indent sn">${dual ? 'IMEI' : 'S/N'}: ${l.serials.map((s, i) => esc(dual && l.serials2?.[i] ? `${s} / ${l.serials2[i]}` : s)).join(', ')}</td></tr>`
      : '';
    return `
        <tr class="item-row">
          <td class="product-name">${esc(l.productName)}</td>
          <td class="r qty-cell">×${esc(l.qty)}</td>
          <td class="r amount-cell">${fmt(l.lineTotal)}</td>
        </tr>
        ${snLine}
        ${discLine}`;
  }).join('');

  const hasDiscount = Number(sale.totalDiscount || 0) > 0;
  const hasVat = Number(sale.totalVat || 0) > 0;

  // VAT: one row per rate (VAT 16% · VAT 8%) when "Show VAT breakdown" is on, else one total.
  const vatLabel = sale.pricesIncludeVat ? 'incl.' : '';
  const byRate: Record<string, number> = {};
  lines.forEach((l) => { if (Number(l.vatAmount) > 0) byRate[String(l.vatRate)] = (byRate[String(l.vatRate)] || 0) + Number(l.vatAmount); });
  const rates = Object.keys(byRate);
  const vatRow = (label: string, v: unknown) => `<tr><td colspan="2" class="text-muted">${label}</td><td class="r text-muted">${fmt(v)}</td></tr>`;
  const vatHtml = st.showVATBreakdown !== false && rates.length
    ? rates.map((r) => vatRow(`VAT ${esc(r)}%${vatLabel ? ` (${vatLabel})` : ''}`, byRate[r])).join('')
    : vatRow(sale.pricesIncludeVat ? 'VAT (included)' : 'VAT', sale.totalVat);

  const totalsHtml = `
    ${hasDiscount ? `
    <tr>
      <td colspan="2">Subtotal</td>
      <td class="r">${fmt(sale.subtotal)}</td>
    </tr>
    <tr>
      <td colspan="2" class="text-muted">Discount</td>
      <td class="r text-muted">-${fmt(sale.totalDiscount)}</td>
    </tr>` : ''}
    ${hasVat ? vatHtml : ''}
    <tr class="total-row">
      <td colspan="2"><strong>TOTAL</strong></td>
      <td class="r"><strong>KES ${fmt(sale.grandTotal)}</strong></td>
    </tr>`;

  // Cash is saved net of change; the receipt shows what was handed over (Cash 500 · Change 300).
  const lastCashIdx = payments.map((p) => String(p.method || '')).lastIndexOf('cash');
  const paymentsHtml = payments.map((p, i) => {
    const method = String(p.method || '');
    const label = esc(method === 'mpesa' ? 'M-Pesa' : method.charAt(0).toUpperCase() + method.slice(1));
    return `<tr>
        <td colspan="2">${label}</td>
        <td class="r">${fmt(Number(p.amount || 0) + (i === lastCashIdx ? Number(sale.change || 0) : 0))}</td>
      </tr>`;
  }).join('');

  const changeHtml = Number(sale.change || 0) > 0
    ? `<tr><td colspan="2" class="text-muted">Change</td><td class="r text-muted">${fmt(sale.change)}</td></tr>`
    : '';

  const customerHtml = custName || custPhone || custPin
    ? `<div class="section">
           ${custName ? `<div><span class="label">Customer:</span> ${custName}</div>` : ''}
           ${custPhone ? `<div><span class="label">Phone:</span> ${custPhone}</div>` : ''}
           ${custPin ? `<div><span class="label">Customer PIN:</span> ${custPin}</div>` : ''}
         </div>`
    : '';

  const notesHtml = saleNotes ? `<div class="section"><span class="label">Note:</span> ${saleNotes}</div>` : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Receipt ${receiptNo}</title>
  <style>
    @page { size: ${narrow ? '58mm' : '80mm'} auto; margin: ${narrow ? '2mm 2mm' : '4mm 4mm'}; }
    @media print { body { width: ${narrow ? '52mm' : '72mm'}; } }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Courier New', Courier, monospace;
      font-size: ${narrow ? '10px' : '11px'};
      line-height: 1.5; color: #000; background: #fff;
      width: ${narrow ? '52mm' : '72mm'};
      padding: 2mm 1mm;
    }
    .center { text-align: center; }
    .r { text-align: right; }
    .bold { font-weight: bold; }
    .text-muted { opacity: 0.65; }
    .indent { padding-left: 8px; }
    .biz-name { font-size: 15px; font-weight: bold; text-align: center; letter-spacing: 0.5px; margin-bottom: 1px; }
    .biz-sub { font-size: 10px; text-align: center; opacity: 0.8; }
    hr { border: none; border-top: 1px dashed #000; margin: 4px 0; }
    hr.solid { border-top: 1px solid #000; }
    hr.double { border-top: 3px double #000; }
    .meta-table { width: 100%; }
    .meta-table td { padding: 0; font-size: 10px; }
    .meta-table td.label { white-space: nowrap; padding-right: 4px; }
    .meta-table td.r { text-align: right; }
    .section { margin: 3px 0; font-size: 10px; }
    .section .label { font-weight: bold; }
    .items-table { width: 100%; border-collapse: collapse; }
    .items-table th { font-size: 9px; text-align: left; padding-bottom: 2px; font-weight: bold; border-bottom: 1px solid #000; }
    .items-table th.r { text-align: right; }
    .items-table td { padding: 2px 0; vertical-align: top; font-size: 10.5px; }
    .product-name { word-break: break-word; max-width: ${narrow ? '90px' : '120px'}; }
    .qty-cell { white-space: nowrap; padding: 0 6px; }
    .amount-cell { white-space: nowrap; }
    .disc-row td { font-size: 9.5px; }
    .sn-row td { padding: 0 0 2px; }
    .sn { font-size: ${narrow ? '8.5px' : '9px'}; overflow-wrap: anywhere; line-height: 1.35; }
    .totals-table { width: 100%; border-collapse: collapse; }
    .totals-table td { padding: 1px 0; font-size: 10.5px; }
    .total-row td { padding-top: 3px; font-size: 13px; border-top: 1px solid #000; }
    .payments-table { width: 100%; border-collapse: collapse; }
    .payments-table td { padding: 1px 0; font-size: 10.5px; }
    .footer { text-align: center; font-size: 10px; margin-top: 6px; line-height: 1.6; }
    .powered { text-align: center; font-size: 9px; opacity: 0.8; margin-top: 2px; font-weight: bold; }
    .kra .wrap { word-break: break-all; }
    .kra .qr { width: 32mm; height: 32mm; margin: 4px auto 0; }
    .kra .qr svg { width: 100%; height: 100%; display: block; }
    .feed { height: 20mm; }
  </style>
</head>
<body>
  <div class="biz-name">${bizName}</div>
  ${bizAddress ? `<div class="biz-sub">${bizAddress}</div>` : ''}
  ${bizPhone ? `<div class="biz-sub">Tel: ${bizPhone}</div>` : ''}
  ${bizEmail ? `<div class="biz-sub">${bizEmail}</div>` : ''}
  ${bizPin ? `<div class="biz-sub">PIN: ${bizPin}</div>` : ''}
  ${headerLines.map((l) => `<div class="biz-sub">${l}</div>`).join('')}

  <hr class="double">

  <table class="meta-table">
    <tr><td class="label">Receipt&nbsp;#</td><td class="r bold">${receiptNo}</td></tr>
    <tr><td class="label">Date</td><td class="r">${saleDate}</td></tr>
    ${locName ? `<tr><td class="label">Branch</td><td class="r">${locName}</td></tr>` : ''}
    ${tillName ? `<tr><td class="label">Till</td><td class="r">${tillName}</td></tr>` : ''}
    ${cashier ? `<tr><td class="label">Cashier</td><td class="r">${cashier}</td></tr>` : ''}
  </table>

  <hr>

  <table class="items-table">
    <thead><tr><th>DESCRIPTION</th><th class="r">QTY</th><th class="r">AMOUNT</th></tr></thead>
    <tbody>${linesHtml}</tbody>
  </table>

  <hr class="solid">

  <table class="totals-table">${totalsHtml}</table>

  <hr>

  <table class="payments-table">
    ${paymentsHtml}
    ${changeHtml}
  </table>

  ${customerHtml || notesHtml ? '<hr>' : ''}
  ${customerHtml}
  ${notesHtml}
  ${kraHtml(kra?.etims || sale.etims, kra?.qrSvg || '')}

  <hr class="double">

  ${footerLines.length ? `<div class="footer">${footerLines.join('<br>')}</div>` : ''}
  <div class="powered">Powered by Milik &bull; milikproperty.com</div>

  <div class="feed"></div>
</body>
</html>`;
}
