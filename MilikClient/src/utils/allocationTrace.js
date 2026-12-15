// Figures behind the statement's "Trace" panel: what a receipt paid, and what paid a bill.

const round2 = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const idOf = (value) => String(value?._id || value || "");

export const isCreditNote = (doc) => String(doc?.noteType || doc?.documentType || "").toUpperCase() === "CREDIT_NOTE";

// A receipt pays a debit note through the note's charge lines, so the allocation holds a line's id.
// Notes without lines, and invoices, are paid under their own id.
export const billTargetIds = (doc) => [idOf(doc), ...(doc?.lines || []).map(idOf)].filter(Boolean);

// Money a receipt put on bills. Rows with no bill are money held for later, not money applied.
export const sumAppliedToBills = (rows = []) =>
  round2(rows.reduce((sum, row) => (row.invoiceId ? sum + Number(row.appliedAmount || 0) : sum), 0));

export const buildBillTrace = (doc, appliedByBill) => {
  const amount = round2(Math.abs(Number(doc?.amount || 0)));
  const receiptApplications = billTargetIds(doc)
    .flatMap((id) => appliedByBill.get(id) || [])
    .sort((a, b) => new Date(a.receiptDate || 0) - new Date(b.receiptDate || 0));
  const appliedAmount = round2(receiptApplications.reduce((sum, row) => sum + Number(row.appliedAmount || 0), 0));
  // An invoice's stored figure also counts credit notes; a note's stored figure may never have been set.
  const stored = doc?.noteType ? null : doc?.outstanding;
  const outstandingAmount = isCreditNote(doc) ? 0 : round2(Math.max(0, stored == null ? amount - appliedAmount : Number(stored)));
  return { amount, appliedAmount, outstandingAmount, receiptApplications };
};
