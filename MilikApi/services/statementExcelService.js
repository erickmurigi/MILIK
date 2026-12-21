// Landlord statement as an Excel workbook — the same document as the PDF (same snapshot, same
// sections, same summary lines), laid out as a working spreadsheet: real numbers (not text), a
// two-row schedule header, frozen header rows, column widths and landscape print setup.
import ExcelJS from "exceljs";
import mongoose from "mongoose";
import LandlordStatement from "../models/LandlordStatement.js";
// registered here so the populates below work wherever this runs (server, scripts, tests)
import "../models/Property.js";
import "../models/Landlord.js";
import "../models/Company.js";
import "../models/Tenant.js";
import "../models/Unit.js";
import { COMPANY_PRINT_FIELDS } from "../utils/printCompanyFields.js";
import { buildStatementPrintModel, getRowStatementColumnAmount, buildStatementPdfCacheKey } from "./statementPdfService.js";
import { getOrBuildDocument, documentEtag } from "../utils/documentCache.js";
import { statementTypeTitle } from "./statementType.js";

const GREEN = "FF0B3B2E";
const LIGHT = "FFF0FAF5";
const GREY = "FFF1F5F9";
const MONEY = '#,##0.00;[Red](#,##0.00);"-"';
const thin = { style: "thin", color: { argb: "FFCBD5E1" } };
const BOX = { top: thin, left: thin, bottom: thin, right: thin };

const toDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const num = (v) => {
  const n = Number(v || 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};
// file names: keep letters (any language), digits, spaces and - . ( ) — drop what file systems reject
const safeFile = (s) => String(s || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
const fileDate = (v) => {
  const d = toDate(v);
  return d ? d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Africa/Nairobi" }).replace("Sept", "Sep") : "";
};

/**
 * One naming convention for every statement download (Excel and PDF), so both sit side by side:
 * "{Property} - Landlord Statement - 01 Sep 2026 to 26 Nov 2026 - STMT-202609-00005.xlsx"
 */
export const statementFilename = ({ propertyName, isSelfManaged, periodStart, periodEnd, periodLabel, statementNumber, ext = "xlsx" }) => {
  const period = periodStart && periodEnd ? `${fileDate(periodStart)} to ${fileDate(periodEnd)}` : periodLabel;
  const parts = [propertyName || "Property", isSelfManaged ? "Property Statement" : "Landlord Statement", period, statementNumber]
    .map(safeFile)
    .filter(Boolean);
  return `${parts.join(" - ")}.${ext}`;
};

/** Content-Disposition with a plain-ASCII name plus the exact UTF-8 name (RFC 6266). */
export const contentDisposition = (filename, disposition = "attachment") => {
  const ascii = String(filename).replace(/[^ -~]/g, "_").replace(/"/g, "");
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
};

export const loadStatementForExport = (statementId, businessId) =>
  LandlordStatement.findOne({ _id: statementId, business: businessId })
    .populate("property", "propertyCode propertyName name address city commissionPercentage commissionRecognitionBasis commissionPaymentMode commissionFixedAmount totalUnits")
    .populate("landlord", "firstName lastName landlordName email phone phoneNumber taxPin")
    .populate("business", `${COMPANY_PRINT_FIELDS} slogan POBOX Street City updatedAt`)
    .lean();

// The expensive part: loads everything and lays out the workbook. Only runs on a cache miss.
const buildStatementExcelBuffer = async (statementId, businessId) => {
  const statement = await loadStatementForExport(statementId, businessId);
  if (!statement) {
    const e = new Error("Statement not found or access denied");
    e.status = 404;
    throw e;
  }
  const m = await buildStatementPrintModel(statement, statementId, businessId);
  const { rows, statementColumns, totals, summary, hasInvoiceVatColumn, isSelfManaged, settlement } = m;

  const wb = new ExcelJS.Workbook();
  wb.creator = m.businessName;
  wb.created = new Date();
  const ws = wb.addWorksheet("Statement", {
    pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
    views: [{ showGridLines: false }],
  });

  // ── schedule columns ─────────────────────────────────────────────────────────
  const groupCols = [
    { label: "Rent", invoiced: (r) => r.invoicedRent, paid: (r) => r.paidRent || r.rentPaid, totInv: totals.invoicedRent ?? summary.rentInvoiced, totPaid: totals.paidRent ?? summary.totalRentReceived },
    ...(hasInvoiceVatColumn
      ? [{ label: "Rent VAT", invoiced: (r) => r.invoicedTax, paid: (r) => r.paidTax, totInv: totals.invoicedTax ?? summary.totalInvoiceVatInvoiced, totPaid: totals.paidTax ?? m.totalInvoiceVatReceived }]
      : []),
    ...statementColumns.map((c) => ({
      label: c.label,
      invoiced: (r) => getRowStatementColumnAmount(r, c.key, "invoiced"),
      paid: (r) => getRowStatementColumnAmount(r, c.key, "paid"),
      totInv: c.invoiced,
      totPaid: c.paid,
    })),
  ];
  const g = groupCols.length;
  const totalCols = 5 + g * 2 + 1;
  const widths = [10, 12, 28, 13, 14, ...Array(g * 2).fill(13), 14];
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });

  let r = 1;
  const merge = (row, from, to) => { if (to > from) ws.mergeCells(row, from, row, to); };
  const sectionTitle = (title) => {
    r += 1;
    const cell = ws.getCell(r, 1);
    cell.value = title.toUpperCase();
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    for (let c = 1; c <= totalCols; c += 1) ws.getCell(r, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: GREEN } };
    r += 1;
  };

  // ── header block ─────────────────────────────────────────────────────────────
  ws.getCell(r, 1).value = m.businessName;
  ws.getCell(r, 1).font = { bold: true, size: 14, color: { argb: GREEN } };
  merge(r, 1, totalCols);
  r += 1;
  const contact = [m.businessPostalAddress, m.businessLocation, m.businessPhone, m.businessEmail].filter(Boolean).join("  ·  ");
  if (contact) {
    ws.getCell(r, 1).value = contact;
    ws.getCell(r, 1).font = { size: 9, color: { argb: "FF475569" } };
    merge(r, 1, totalCols);
    r += 1;
  }
  r += 1;
  const docTitle = isSelfManaged ? "Property Performance Statement" : "Landlord Statement";
  const statementType = statementTypeTitle(statement);
  ws.getCell(r, 1).value = `${docTitle.toUpperCase()} — ${statementType.toUpperCase()}`;
  ws.getCell(r, 1).font = { bold: true, size: 12 };
  merge(r, 1, totalCols);
  r += 1;
  const meta = [
    ["Statement No.", statement.statementNumber || "—"],
    ["Landlord / Owner", m.landlordName],
    ...(statement.landlord?.taxPin ? [["Landlord KRA PIN", statement.landlord.taxPin]] : []),
    ["Property", m.propertyName],
    ["Period", m.statementPeriodLabel],
    ["Generated", toDate(statement.generatedAt || statement.updatedAt) || new Date()],
  ];
  for (const [label, value] of meta) {
    ws.getCell(r, 1).value = label;
    ws.getCell(r, 1).font = { bold: true, size: 9, color: { argb: "FF475569" } };
    merge(r, 1, 2);
    const v = ws.getCell(r, 3);
    v.value = value;
    v.font = { bold: true, size: 10 };
    if (value instanceof Date) v.numFmt = "dd/mm/yyyy";
    v.alignment = { horizontal: "left" };
    merge(r, 3, 6);
    r += 1;
  }

  // ── statement schedule ───────────────────────────────────────────────────────
  sectionTitle("Statement Schedule");
  const h1 = r;
  const h2 = r + 1;
  const head = (row, col, text) => {
    const c = ws.getCell(row, col);
    c.value = text;
    c.font = { bold: true, size: 9 };
    c.alignment = { vertical: "middle", horizontal: col <= 3 ? "left" : "center", wrapText: true };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: GREY } };
    c.border = BOX;
  };
  ["Unit", "A/c No.", "Tenant / Resident", "Per Month", "Balance B/F"].forEach((t, i) => {
    head(h1, i + 1, t);
    head(h2, i + 1, "");
    ws.mergeCells(h1, i + 1, h2, i + 1);
  });
  head(h1, 6, "Amount Invoiced");
  for (let c = 7; c <= 5 + g; c += 1) head(h1, c, "");
  merge(h1, 6, 5 + g);
  head(h1, 6 + g, "Amount Received");
  for (let c = 7 + g; c <= 5 + 2 * g; c += 1) head(h1, c, "");
  merge(h1, 6 + g, 5 + 2 * g);
  head(h1, totalCols, "Balance C/F");
  head(h2, totalCols, "");
  ws.mergeCells(h1, totalCols, h2, totalCols);
  groupCols.forEach((col, i) => {
    head(h2, 6 + i, col.label);
    head(h2, 6 + g + i, col.label);
  });
  ws.getRow(h1).height = 18;
  ws.getRow(h2).height = 18;
  r = h2 + 1;
  // printed: the schedule header repeats at the top of every page (no frozen panes — the header
  // block is 14 rows, freezing it would take half the screen)
  ws.pageSetup.printTitlesRow = `${h1}:${h2}`;

  let blankRow = false; // a moved-out line: who and when, no figures
  const moneyCell = (row, col, value, bold = false) => {
    const c = ws.getCell(row, col);
    c.value = blankRow ? "-" : num(value);
    c.numFmt = MONEY;
    c.border = BOX;
    if (bold) c.font = { bold: true };
  };
  for (const row of rows) {
    blankRow = Boolean(row.amountsHidden);
    const cells = [row.unit || row.unitNumber || "-", row.accountNo || "-", row.tenantName || "VACANT"];
    cells.forEach((v, i) => { const c = ws.getCell(r, i + 1); c.value = v; c.border = BOX; });
    moneyCell(r, 4, row.perMonth);
    moneyCell(r, 5, row.openingBalance ?? row.balanceBF);
    groupCols.forEach((col, i) => {
      moneyCell(r, 6 + i, col.invoiced(row));
      moneyCell(r, 6 + g + i, col.paid(row));
    });
    moneyCell(r, totalCols, row.closingBalance ?? row.balanceCF, true);
    r += 1;
  }
  blankRow = false;
  // totals: the snapshot's own totals, exactly as the PDF prints them
  ws.getCell(r, 1).value = "Total";
  merge(r, 1, 3);
  moneyCell(r, 4, totals.perMonth, true);
  moneyCell(r, 5, totals.openingBalance ?? summary.openingBalance, true);
  groupCols.forEach((col, i) => {
    moneyCell(r, 6 + i, col.totInv, true);
    moneyCell(r, 6 + g + i, col.totPaid, true);
  });
  moneyCell(r, totalCols, totals.closingBalance ?? summary.closingBalance, true);
  for (let c = 1; c <= totalCols; c += 1) {
    const cell = ws.getCell(r, c);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: LIGHT } };
    cell.font = { bold: true };
    cell.border = BOX;
  }
  r += 1;

  // ── simple sections (date / description / amount) ───────────────────────────
  const simpleSection = (title, items, total, emptyText) => {
    sectionTitle(title);
    ["Date", "Description", "", "Amount"].forEach((t, i) => head(r, i === 3 ? 6 : i + 1, t));
    merge(r, 2, 5);
    r += 1;
    if (!items.length) {
      ws.getCell(r, 1).value = emptyText;
      ws.getCell(r, 1).font = { italic: true, color: { argb: "FF64748B" } };
      merge(r, 1, 6);
      r += 1;
    }
    for (const it of items) {
      const d = ws.getCell(r, 1);
      d.value = toDate(it.date);
      d.numFmt = "dd/mm/yyyy";
      d.border = BOX;
      ws.getCell(r, 2).value = it.description || "";
      merge(r, 2, 5);
      moneyCell(r, 6, it.amount);
      r += 1;
    }
    ws.getCell(r, 5).value = "Total";
    ws.getCell(r, 5).font = { bold: true };
    moneyCell(r, 6, total, true);
    r += 1;
  };

  simpleSection("Additions", m.additionRows, m.additionsAmount, "No additions posted in this period");
  simpleSection("Expenses & Deductions", m.expenseRows, m.printableDeductionsTotal, "No expenses or deductions posted in this period");

  if (!isSelfManaged) {
    sectionTitle("Payments Collected Directly by Landlord");
    if (!m.directToLandlordRows.length) {
      ws.getCell(r, 1).value = "No payments collected directly by landlord this period.";
      ws.getCell(r, 1).font = { italic: true, color: { argb: "FF64748B" } };
      merge(r, 1, 6);
      r += 1;
    } else {
      ["Date", "Unit", "Tenant", "Type", "Reference", "Amount"].forEach((t, i) => head(r, i + 1, t));
      r += 1;
      for (const it of m.directToLandlordRows) {
        const d = ws.getCell(r, 1);
        d.value = toDate(it.date);
        d.numFmt = "dd/mm/yyyy";
        [it.unit || "-", it.tenantName || "-", it.typeLabel || it.paymentType || "Rent", it.receiptRef || "-"].forEach((v, i) => { ws.getCell(r, i + 2).value = v; });
        moneyCell(r, 6, it.amount);
        r += 1;
      }
      ws.getCell(r, 5).value = "Total";
      ws.getCell(r, 5).font = { bold: true };
      moneyCell(r, 6, m.printableDirectToLandlordTotal, true);
      r += 1;
      ws.getCell(r, 1).value = "These amounts were received directly by the landlord from tenants and are NOT included in the manager's remittance transfer.";
      ws.getCell(r, 1).font = { italic: true, size: 9, color: { argb: "FF64748B" } };
      merge(r, 1, totalCols);
      r += 1;
    }
  }

  if (m.earlyPayoutRows.length) simpleSection("Early Payouts to Landlord", m.earlyPayoutRows, m.totalEarlyPayouts, "");
  if (m.advanceRecoveryRows.length) simpleSection("Advance Recoveries", m.advanceRecoveryRows, m.totalAdvanceRecoveries, "");
  if (m.depositSettlementAdditionRows.length) {
    simpleSection(
      "Deposits You Now Hold",
      m.depositSettlementAdditionRows.map((it) => ({ date: it.date, description: `${it.description || "Deposit remittance"}${it.unit ? ` (${it.unit})` : ""}`, amount: it.amount })),
      m.depositSettlementTotals.additions || 0,
      ""
    );
  }

  // ── settlement summary: the same lines, under the same conditions, as the PDF ─
  sectionTitle("Statement Summary");
  const line = (label, amount, { negative = false, bold = false, fill = null } = {}) => {
    ws.getCell(r, 1).value = label;
    merge(r, 1, 5);
    const c = ws.getCell(r, 6);
    c.value = negative ? -Math.abs(num(amount)) : num(amount);
    c.numFmt = MONEY;
    if (bold) { ws.getCell(r, 1).font = { bold: true }; c.font = { bold: true }; }
    if (fill) for (let col = 1; col <= 6; col += 1) ws.getCell(r, col).fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
    r += 1;
  };
  const group = (label) => {
    ws.getCell(r, 1).value = label;
    ws.getCell(r, 1).font = { bold: true, size: 9, color: { argb: GREEN } };
    merge(r, 1, 6);
    r += 1;
  };

  group("Collections");
  line(m.summaryBasisLabel, m.summaryBasisAmount);
  if (m.openingSettlementBalance !== 0) line("Opening balance carried forward", m.openingSettlementBalance);
  if (m.additionsAmount > 0) line("Additions", m.additionsAmount);
  if (m.utilityPassThroughAmount > 0) line(m.utilityPassThroughLabel, m.utilityPassThroughAmount);
  if (m.invoiceVatPassThroughAmount > 0) line(m.invoiceVatPassThroughLabel, m.invoiceVatPassThroughAmount);
  if (m.commissionAmount > 0 || m.nonCommissionDeductions > 0) {
    group(isSelfManaged ? "Deductions" : "Management Fees & Deductions");
    if (m.commissionAmount > 0) line("Management commission", m.commissionAmount, { negative: true });
    if (m.commissionTaxAmount > 0) line(`VAT on management commission${m.commissionTaxRate > 0 ? ` (${m.commissionTaxRate}%)` : ""}`, m.commissionTaxAmount, { negative: true });
    if (m.nonCommissionDeductions > 0) line(isSelfManaged ? "Expenses & deductions" : "Other expenses & deductions", m.nonCommissionDeductions, { negative: true });
  }
  if (m.totalEarlyPayouts > 0 || m.totalAdvanceRecoveries > 0) {
    line("Balance before payouts", settlement.amount + m.totalEarlyPayouts + m.totalAdvanceRecoveries, { bold: true });
    if (m.totalEarlyPayouts > 0) line("Early payout already paid to you", m.totalEarlyPayouts, { negative: true });
    if (m.totalAdvanceRecoveries > 0) line("Advance recovery deduction", m.totalAdvanceRecoveries, { negative: true });
  }
  line(isSelfManaged ? settlement.label : settlement.isNegative ? "Landlord owes manager" : "Manager will transfer to you", settlement.amount, { negative: settlement.isNegative, bold: true, fill: LIGHT });
  if (!isSelfManaged && m.directToLandlordAmount > 0) {
    group("Your Total Income This Period");
    line("Manager transfer to you", m.managerTransferToLandlordThisPeriod);
    line("Received directly from tenants", m.directToLandlordAmount);
    if (settlement.isNegative) line("Less: amount owed to manager", settlement.amount, { negative: true });
    line("Total income this period", m.managerTransferToLandlordThisPeriod + m.directToLandlordAmount - (settlement.isNegative ? settlement.amount : 0), { bold: true, fill: LIGHT });
  }
  if (Number(m.depositSettlementTotals.additions || 0) > 0) {
    group("Deposits You Now Hold");
    line("Recognised this period (not income — held for tenants)", m.depositSettlementTotals.additions);
  }
  if (summary.prepaymentRecognition === "on_invoice_allocation" && Number(summary.unappliedPayments || 0) > 0) {
    group("Prepayments Held");
    line("Paid by tenants ahead of their rent bill (not yet due, not yet remitted)", summary.unappliedPayments);
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
};

const notFound = () => {
  const e = new Error("Statement not found or access denied");
  e.status = 404;
  return e;
};

/**
 * Cheap lookup (one small read + the company's updatedAt) giving everything needed to answer a
 * download without building it: the cache key, the ETag and the file name. Shared by PDF and Excel.
 */
export const statementDocumentInfo = async (statementId, businessId, ext) => {
  const [lean, company] = await Promise.all([
    LandlordStatement.findOne(
      { _id: statementId, business: businessId },
      "_id status updatedAt generatedAt statementNumber periodStart periodEnd property metadata.workspace.periodStart metadata.workspace.periodEnd metadata.workspace.propertyLabel metadata.workspace.summary.isSelfManaged"
    ).populate("property", "propertyName name").lean(),
    mongoose.connection.db.collection("companies").findOne({ _id: new mongoose.Types.ObjectId(String(businessId)) }, { projection: { updatedAt: 1 } }),
  ]);
  if (!lean) throw notFound();
  const ws = lean.metadata?.workspace || {};
  const key = buildStatementPdfCacheKey(lean, company?.updatedAt);
  const filename = statementFilename({
    propertyName: lean.property?.propertyName || lean.property?.name || String(ws.propertyLabel || "").replace(/^\[[^\]]*\]\s*/, ""),
    isSelfManaged: Boolean(ws.summary?.isSelfManaged),
    periodStart: lean.periodStart || ws.periodStart,
    periodEnd: lean.periodEnd || ws.periodEnd,
    statementNumber: lean.statementNumber || String(statementId),
    ext,
  });
  return { lean, companyUpdatedAt: company?.updatedAt || null, key, etag: documentEtag(key, ext), filename };
};

/** The workbook for a statement — from the shared cache when this version was exported before. */
export const generateStatementExcel = async (statementId, businessId, info = null) => {
  const meta = info || (await statementDocumentInfo(statementId, businessId, "xlsx"));
  const buffer = await getOrBuildDocument(meta.key, "xlsx", () => buildStatementExcelBuffer(statementId, businessId));
  return { buffer, filename: meta.filename, etag: meta.etag };
};
