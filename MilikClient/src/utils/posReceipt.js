import { escapeHtml as esc, getCompanyDetails } from "./printKitCore";
import { onSettingsChanged } from "./settingsSync";
import { inventoryApi } from "../services/inventoryApi";

const fmt = (n) =>
  Number(n || 0).toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtDate = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-KE", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
    : "";


// KRA eTIMS block: the CU invoice number, signature and QR once KRA has signed the sale; "pending" until
// then (reprint from Sales History later). kra = { etims, qrSvg } from GET /pos/sales/:id/etims.
const kraHtml = (etims, qrSvg) => {
  if (!etims || etims.status === "cancelled") return "";
  if (etims.status !== "sent") {
    return `<hr><div class="section center"><span class="label">KRA:</span> ${etims.status === "failed" ? "not sent yet" : "pending"}<br><span class="text-muted">Reprint from Sales History once sent</span></div>`;
  }
  return `<hr>
  <div class="section kra">
    <div class="center bold">KRA eTIMS</div>
    ${etims.invoiceNumber ? `<div><span class="label">CU invoice no:</span> ${esc(etims.invoiceNumber)}</div>` : ""}
    ${etims.receiptSignature ? `<div class="wrap"><span class="label">Signature:</span> ${esc(etims.receiptSignature)}</div>` : ""}
    ${etims.internalData ? `<div class="wrap"><span class="label">Internal data:</span> ${esc(etims.internalData)}</div>` : ""}
    ${qrSvg ? `<div class="qr">${qrSvg}</div>` : ""}
  </div>`;
};

/**
 * Opens a print-ready receipt in a new window.
 * Roll-paper layout: deliberately NOT the A4 print kit. Compatible with 80mm thermal printers (set printer paper size to 80mm roll).
 * When the sale went to KRA eTIMS (sale.etims set) the latest KRA status and QR code are fetched first;
 * the window is opened straight away so the pop-up blocker still sees the click.
 *
 * @param {object} sale      - POSSale document returned by the API
 * @param {object} company   - currentCompany from Redux (name, phone, email, etc.)
 * @param {object} ctx       - { locationName, tillName } from terminal state (fallback if not populated on sale)
 */
// The company's Receipt Settings (header, footer, what to show, paper width), kept for a minute so a
// run of reprints doesn't ask each time. ctx.settings (the till already has them) skips the request.
let settingsCache = { at: 0, data: null };
/** After POS settings are saved: the next receipt reads them fresh. */
export const forgetReceiptSettings = () => { settingsCache = { at: 0, data: null }; };
onSettingsChanged("inventoryPos", forgetReceiptSettings);
const receiptSettings = (given) => {
  if (given) return Promise.resolve(given);
  if (settingsCache.data && Date.now() - settingsCache.at < 60000) return Promise.resolve(settingsCache.data);
  return inventoryApi.getPOSSettings()
    .then((d) => { settingsCache = { at: Date.now(), data: d?.data ?? d ?? {} }; return settingsCache.data; })
    .catch(() => ({}));
};

export function printReceipt(sale, company = {}, ctx = {}) {
  const win = window.open("", "_blank", "width=420,height=640,menubar=no,toolbar=no");
  if (!win) {
    alert(
      "Pop-up blocked — please allow pop-ups for this site to print receipts, then try again."
    );
    return;
  }
  const write = ([settings, kra]) => {
    win.document.open();
    win.document.write(receiptHtml(sale, company, { ...ctx, settings: settings || {} }, kra));
    win.document.close();
  };
  win.document.write("<p style=\"font-family:monospace;font-size:11px\">Preparing receipt…</p>");
  const kra = !sale?.etims || !sale?._id
    ? Promise.resolve(null)
    : inventoryApi.getSaleEtims(sale._id).catch(() => ({ etims: sale.etims, qrSvg: "" }));
  Promise.all([receiptSettings(ctx.settings), kra]).then(write);
}

function receiptHtml(sale, company = {}, ctx = {}, kra = null) {
  // Same company identity as the A4 documents (name, address, phone, email, PIN), laid out for roll paper.
  const co          = getCompanyDetails(company);
  const [bizPhone, bizEmail] = [company?.phone || company?.phoneNo || company?.phoneNumber || company?.mobile || "", company?.email || company?.companyEmail || ""].map(esc);
  const bizName     = esc(company?.companyName || company?.name ? co.name : "POS Terminal");
  const bizAddress  = esc(co.address || company?.physicalAddress || "");
  const bizPin      = esc(company?.taxPIN || "");

  const st          = ctx.settings || {};
  const narrow      = String(st.receiptPaper) === "58";
  const headerLines = String(st.receiptHeader || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(esc);
  const footerLines = String(st.receiptFooter ?? "Thank you for your business!").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(esc);
  const receiptNo   = esc(sale.receiptNumber  || "");
  const saleDate    = fmtDate(sale.createdAt);
  const cashier     = st.showCashierName === false ? "" : esc(sale.cashier?.name  || sale.cashier?.fullName || "");
  const locName     = esc(sale.location?.name || ctx.locationName || "");
  const tillName    = esc(sale.session?.till?.name || ctx.tillName || "");
  const custName    = esc(sale.customerName   || "");
  const custPhone   = esc(sale.customerPhone  || "");
  const custPin     = esc(sale.customerPin    || "");
  const saleNotes   = esc(sale.notes          || "");

  const lines       = sale.lines ?? [];
  const payments    = sale.payments ?? [];

  const linesHtml = lines
    .map((l) => {
      const hasDisc = Number(l.discount || 0) > 0;
      const discLine = hasDisc
        ? `<tr class="disc-row">
             <td colspan="2" class="indent text-muted">Discount</td>
             <td class="r text-muted">-${fmt(l.discount * l.qty)}</td>
           </tr>`
        : "";
      // serial-tracked: the units sold (warranty), small under the item
      // dual-SIM phones carry IMEI 2 alongside (serials2, same order): "IMEI: 3569… / 3569…"
      const dual = Array.isArray(l.serials2) && l.serials2.some(Boolean);
      const sn = Array.isArray(l.serials) && l.serials.length
        ? `<tr class="sn-row"><td colspan="3" class="indent text-muted">${dual ? "IMEI" : "S/N"}: ${l.serials.map((s, i) => esc(dual && l.serials2[i] ? `${s} / ${l.serials2[i]}` : s)).join(", ")}</td></tr>`
        : "";
      return `
        <tr class="item-row">
          <td class="product-name">${esc(l.productName)}</td>
          <td class="r qty-cell">×${esc(l.qty)}</td>
          <td class="r amount-cell">${fmt(l.lineTotal)}</td>
        </tr>
        ${sn}
        ${discLine}`;
    })
    .join("");

  const hasDiscount = Number(sale.totalDiscount || 0) > 0;
  const hasVat      = Number(sale.totalVat      || 0) > 0;

  // VAT: one row per rate (VAT 16% · VAT 8%) when "Show VAT breakdown" is on, else one total.
  const vatLabel = sale.pricesIncludeVat ? "incl." : "";
  const byRate = {};
  lines.forEach((l) => { if (Number(l.vatAmount) > 0) byRate[l.vatRate] = (byRate[l.vatRate] || 0) + Number(l.vatAmount); });
  const rates = Object.keys(byRate);
  const vatRow = (label, v) => `<tr><td colspan="2" class="text-muted">${label}</td><td class="r text-muted">${fmt(v)}</td></tr>`;
  const vatHtml = st.showVATBreakdown !== false && rates.length
    ? rates.map((r) => vatRow(`VAT ${esc(r)}%${vatLabel ? ` (${vatLabel})` : ""}`, byRate[r])).join("")
    : vatRow(sale.pricesIncludeVat ? "VAT (included)" : "VAT", sale.totalVat);

  const totalsHtml = `
    ${hasDiscount ? `
    <tr>
      <td colspan="2">Subtotal</td>
      <td class="r">${fmt(sale.subtotal)}</td>
    </tr>
    <tr>
      <td colspan="2" class="text-muted">Discount</td>
      <td class="r text-muted">-${fmt(sale.totalDiscount)}</td>
    </tr>` : ""}
    ${hasVat ? vatHtml : ""}
    <tr class="total-row">
      <td colspan="2"><strong>TOTAL</strong></td>
      <td class="r"><strong>KES ${fmt(sale.grandTotal)}</strong></td>
    </tr>`;

  // Cash is saved net of change; the receipt shows what was handed over (Cash 500 · Change 300).
  const lastCashIdx = payments.map((p) => String(p.method || "")).lastIndexOf("cash");
  const paymentsHtml = payments
    .map((p, i) => {
      const method = String(p.method || "");
      const label = esc(method === "mpesa" ? "M-Pesa" : method.charAt(0).toUpperCase() + method.slice(1));
      return `<tr>
        <td colspan="2">${label}</td>
        <td class="r">${fmt(Number(p.amount || 0) + (i === lastCashIdx ? Number(sale.change || 0) : 0))}</td>
      </tr>`;
    })
    .join("");

  const changeHtml =
    Number(sale.change || 0) > 0
      ? `<tr><td colspan="2" class="text-muted">Change</td><td class="r text-muted">${fmt(sale.change)}</td></tr>`
      : "";

  const customerHtml =
    custName || custPhone || custPin
      ? `<div class="section">
           ${custName  ? `<div><span class="label">Customer:</span> ${custName}</div>`  : ""}
           ${custPhone ? `<div><span class="label">Phone:</span> ${custPhone}</div>` : ""}
           ${custPin   ? `<div><span class="label">Customer PIN:</span> ${custPin}</div>` : ""}
         </div>`
      : "";

  const notesHtml = saleNotes
    ? `<div class="section"><span class="label">Note:</span> ${saleNotes}</div>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Receipt ${receiptNo}</title>
  <style>
    @page {
      size: ${narrow ? "58mm" : "80mm"} auto;
      margin: ${narrow ? "2mm 2mm" : "4mm 4mm"};
    }
    @media print {
      body { width: ${narrow ? "52mm" : "72mm"}; }
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Courier New', Courier, monospace;
      font-size: ${narrow ? "10px" : "11px"};
      line-height: 1.5;
      color: #000;
      background: #fff;
      width: ${narrow ? "52mm" : "72mm"};
      padding: 2mm 1mm;
    }
    .center   { text-align: center; }
    .r        { text-align: right; }
    .bold     { font-weight: bold; }
    .text-muted { opacity: 0.65; }
    .indent   { padding-left: 8px; }

    .biz-name {
      font-size: 15px;
      font-weight: bold;
      text-align: center;
      letter-spacing: 0.5px;
      margin-bottom: 1px;
    }
    .biz-sub  { font-size: 10px; text-align: center; opacity: 0.8; }

    hr {
      border: none;
      border-top: 1px dashed #000;
      margin: 4px 0;
    }
    hr.solid  { border-top: 1px solid #000; }
    hr.double { border-top: 3px double #000; }

    .meta-table { width: 100%; }
    .meta-table td { padding: 0; font-size: 10px; }
    .meta-table td.label { white-space: nowrap; padding-right: 4px; }
    .meta-table td.r    { text-align: right; }

    .section  { margin: 3px 0; font-size: 10px; }
    .section .label { font-weight: bold; }

    .items-table { width: 100%; border-collapse: collapse; }
    .items-table th { font-size: 9px; text-align: left; padding-bottom: 2px; font-weight: bold; border-bottom: 1px solid #000; }
    .items-table th.r { text-align: right; }
    .items-table td { padding: 2px 0; vertical-align: top; font-size: 10.5px; }
    .product-name { word-break: break-word; max-width: ${narrow ? "90px" : "120px"}; }
    .qty-cell { white-space: nowrap; padding: 0 6px; }
    .amount-cell { white-space: nowrap; }
    .item-row + .disc-row td { font-size: 9.5px; }
    .sn-row td { font-size: 9px; padding-top: 0; word-break: break-all; }

    .totals-table  { width: 100%; border-collapse: collapse; }
    .totals-table td { padding: 1px 0; font-size: 10.5px; }
    .total-row td  { padding-top: 3px; font-size: 13px; border-top: 1px solid #000; }

    .payments-table { width: 100%; border-collapse: collapse; }
    .payments-table td { padding: 1px 0; font-size: 10.5px; }

    .footer {
      text-align: center;
      font-size: 10px;
      margin-top: 6px;
      line-height: 1.6;
    }
    .powered {
      text-align: center;
      font-size: 9px;
      opacity: 0.8;
      margin-top: 2px;
      font-weight: bold;
    }
    .kra .wrap { word-break: break-all; }
    .kra .qr { width: 32mm; height: 32mm; margin: 4px auto 0; }
    .kra .qr svg { width: 100%; height: 100%; display: block; }
    /* Extra whitespace at bottom so thermal paper feeds past the cutter */
    .feed { height: 20mm; }
  </style>
</head>
<body>

  <!-- Business Header -->
  <div class="biz-name">${bizName}</div>
  ${bizAddress ? `<div class="biz-sub">${bizAddress}</div>` : ""}
  ${bizPhone   ? `<div class="biz-sub">Tel: ${bizPhone}</div>` : ""}
  ${bizEmail   ? `<div class="biz-sub">${bizEmail}</div>` : ""}
  ${bizPin     ? `<div class="biz-sub">PIN: ${bizPin}</div>` : ""}
  ${headerLines.map((l) => `<div class="biz-sub">${l}</div>`).join("")}

  <hr class="double">

  <!-- Receipt Meta -->
  <table class="meta-table">
    <tr>
      <td class="label">Receipt&nbsp;#</td>
      <td class="r bold">${receiptNo}</td>
    </tr>
    <tr>
      <td class="label">Date</td>
      <td class="r">${saleDate}</td>
    </tr>
    ${locName  ? `<tr><td class="label">Branch</td><td class="r">${locName}</td></tr>` : ""}
    ${tillName ? `<tr><td class="label">Till</td><td class="r">${tillName}</td></tr>` : ""}
    ${cashier  ? `<tr><td class="label">Cashier</td><td class="r">${cashier}</td></tr>` : ""}
  </table>

  <hr>

  <!-- Line Items -->
  <table class="items-table">
    <thead>
      <tr>
        <th>DESCRIPTION</th>
        <th class="r">QTY</th>
        <th class="r">AMOUNT</th>
      </tr>
    </thead>
    <tbody>
      ${linesHtml}
    </tbody>
  </table>

  <hr class="solid">

  <!-- Totals -->
  <table class="totals-table">
    ${totalsHtml}
  </table>

  <hr>

  <!-- Payments -->
  <table class="payments-table">
    ${paymentsHtml}
    ${changeHtml}
  </table>

  ${customerHtml || notesHtml ? "<hr>" : ""}
  ${customerHtml}
  ${notesHtml}
  ${kraHtml(kra?.etims || sale.etims, kra?.qrSvg || "")}

  <hr class="double">

  ${footerLines.length ? `<div class="footer">${footerLines.join("<br>")}</div>` : ""}
  <div class="powered">Powered by Milik &bull; milikproperty.com</div>

  <div class="feed"></div>

  <script>
    window.addEventListener('load', function () {
      window.print();
      // Close the window after print dialog is dismissed
      window.addEventListener('afterprint', function () { window.close(); });
    });
  </script>
</body>
</html>`;

  return html;
}
