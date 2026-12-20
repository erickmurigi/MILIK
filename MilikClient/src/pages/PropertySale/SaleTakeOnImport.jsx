import React from "react";
import ImportModal from "../../components/Modals/ImportModal";
import { saleApi, fmtKES } from "../../services/propertySaleApi";

// Take-on of sales made before going live on Milik. The file is read in the browser, then the server
// checks every row (units free, buyers, amounts) without saving anything; only rows that pass are
// imported, and the totals are shown first so they can be ticked against the old records.
const readTakeOnFile = async (file) => {
  const { parseSaleTakeOnExcel } = await import("../../utils/excelTemplates");
  const { rows } = await parseSaleTakeOnExcel(file);
  const check = await saleApi.checkTakeOn(rows);
  const okRows = new Set((check?.successful || []).map((s) => s.row));
  const errors = (check?.failed || []).map((f) => ({ row: f.row, label: f.label, errors: [f.error] }));
  const valid = rows
    .filter((r) => okRows.has(r._row))
    .map((r) => ({ ...r, _check: check.successful.find((s) => s.row === r._row) }));
  return { valid, errors, total: rows.length, validCount: valid.length, errorCount: errors.length, totals: check?.totals || {} };
};

const downloadTemplate = () => import("../../utils/excelTemplates").then((m) => m.downloadSaleTakeOnTemplate());

const Figure = ({ label, value, tone = "text-slate-900" }) => (
  <div className="border border-slate-200 bg-white px-3 py-2">
    <div className="text-[10px] font-black uppercase tracking-wide text-slate-500">{label}</div>
    <div className={`mt-0.5 text-sm font-black tabular-nums ${tone}`}>{value}</div>
  </div>
);

const TakeOnTotals = ({ totals = {} }) => (
  <div>
    <p className="mb-1.5 text-[10px] font-black uppercase tracking-wide text-slate-500">
      Totals of the valid rows — check these against your old records before importing
    </p>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      <Figure label="Sales" value={totals.sales ?? 0} />
      <Figure label="Agreed price" value={fmtKES(totals.agreedPrice)} />
      <Figure label="Paid before go-live" value={fmtKES(totals.paid)} tone="text-emerald-700" />
      <Figure label="Still owed" value={fmtKES(totals.balance)} tone="text-[#F85A00]" />
      <Figure label="New buyers" value={totals.newBuyers ?? 0} />
    </div>
  </div>
);

const SaleTakeOnImport = ({ isOpen, onClose, onDone }) => (
  <ImportModal
    isOpen={isOpen}
    onClose={onClose}
    title="Bring In Existing Sales"
    entityName="sale"
    parseFile={readTakeOnFile}
    downloadTemplate={downloadTemplate}
    onImport={async (rows) => {
      const res = await saleApi.importTakeOn(rows.map(({ _check, ...r }) => r));
      await onDone?.();
      return res;
    }}
    renderSummary={(result) => <TakeOnTotals totals={result.totals} />}
    getErrorRowLabel={(e) => e.label}
    getFailureRowLabel={(f) => f.label}
    previewCols={[
      { header: "Unit", render: (r) => <span className="font-semibold">{r._check?.unit || r.unit}</span> },
      { header: "Buyer", render: (r) => <>{r.buyerName}{r._check?.buyerIsNew ? <span className="ml-1 text-[10px] text-slate-400">new</span> : null}</> },
      { header: "Price", render: (r) => fmtKES(r._check?.agreedPrice) },
      { header: "Paid", render: (r) => fmtKES(r._check?.paid) },
      { header: "Owed", render: (r) => fmtKES(r._check?.balance) },
      { header: "Sale date", render: (r) => r.saleDate },
    ]}
  />
);

export default SaleTakeOnImport;
