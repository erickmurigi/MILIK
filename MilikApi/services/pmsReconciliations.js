// PMS sub-ledgers against the GL control accounts they feed (Accounts → Ledger Diagnostics, via
// services/glHealthChecks.js). Each sub-ledger mirrors the posting rules exactly, so a difference is a real
// gap between the books and PMS's own records — never a definition mismatch:
//
//   Tenant receivables  = what tenants owe on bills that posted to the main ledger (posted invoices and
//                         debit notes, not off-ledger/property-ledger ones), same balance logic as the
//                         dashboard's arrears. GL: every account invoices post their receivable line to
//                         (the company's tenant receivable, plus any property's own).
//   Unallocated receipts = receipt money not yet applied to a bill (allocationSummary.unapplied of posted
//                         receipts). GL: the tenant advance / unallocated receipts liability.
//   Landlord payable (2110) = per property and landlord, what the latest processed statement says is still
//                         owed (or still to recover). GL: 2110 for that property+landlord as of that
//                         statement's cut-off, filtered exactly as landlordPayableService.postLandlordPayable
//                         trues it up — so each chain is compared like with like, and a later receipt that the
//                         next statement will absorb is never counted as a difference.
import mongoose from "mongoose";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import TenantInvoice from "../models/TenantInvoice.js";
import TenantInvoiceNote from "../models/TenantInvoiceNote.js";
import RentPayment from "../models/RentPayment.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import { round2 } from "../utils/math.js";
import { debitExpr, creditExpr } from "./ledgerExpressions.js";
import { outstandingExpr, loadSettledAmounts, chargesOfNote } from "./pmsDashboardService.js";
import { resolveLandlordRemittancePayableAccount } from "./propertyAccountingService.js";

const REPORT_STATUSES = ["approved", "reversed"];
const roleOf = { $ifNull: ["$metadata.postingRole", "$metadata.originalMetadata.postingRole"] };

const glNetByAccounts = async (business, accountIds) => {
  if (!accountIds.length) return 0;
  const [row] = await FinancialLedgerEntry.aggregate([
    { $match: { business, accountId: { $in: accountIds }, status: { $in: REPORT_STATUSES } } },
    { $group: { _id: null, debit: { $sum: debitExpr }, credit: { $sum: creditExpr } } },
  ]).allowDiskUse(true);
  return round2((row?.debit || 0) - (row?.credit || 0));
};

// What tenants owe on bills that reached the main ledger (dashboard arrears logic, posted bills only)
const postedTenantOutstanding = async (business) => {
  const unpaid = { business, status: { $in: ["pending", "partially_paid"] }, ledgerMode: { $ne: "off_ledger" }, postingStatus: "posted" };
  const [[invoices], unsynced, notes] = await Promise.all([
    TenantInvoice.aggregate([{ $match: unpaid }, { $group: { _id: null, total: { $sum: outstandingExpr } } }]),
    TenantInvoice.find({ ...unpaid, outstanding: null }).select("amount").lean(),
    TenantInvoiceNote.find({ business, noteType: "DEBIT_NOTE", postingStatus: "posted", status: { $nin: ["paid", "draft", "cancelled", "reversed"] } })
      .select("amount outstanding lines._id lines.amount").lean(),
  ]);
  const charges = notes.flatMap(chargesOfNote);
  const settled = await loadSettledAmounts(business, [...unsynced, ...charges.filter((c) => c.outstanding == null)].map((d) => d._id));
  const settledOf = (doc) => Math.min(Number(doc.amount || 0), settled.get(String(doc._id)) || 0);
  let total = Number(invoices?.total || 0);
  unsynced.forEach((invoice) => { total -= settledOf(invoice); });
  charges.forEach((c) => { total += Math.max(0, c.outstanding ?? c.amount - settledOf(c)); });
  return round2(total);
};

const tenantReceivables = async (business) => {
  // every account invoices / notes have posted their receivable line to
  const accountIds = await FinancialLedgerEntry.distinct("accountId", {
    business, sourceTransactionType: { $in: ["invoice", "invoice_note"] }, "metadata.postingRole": "tenant_receivable",
  });
  if (!accountIds.length) return null;
  const [gl, subledger, accounts] = await Promise.all([
    glNetByAccounts(business, accountIds),
    postedTenantOutstanding(business),
    ChartOfAccount.find({ _id: { $in: accountIds } }).select("code name").lean(),
  ]);
  return {
    key: "pms-tenant-receivables", label: "Tenant receivables vs what tenants owe on posted bills",
    account: { code: accounts.map((a) => a.code).join(", "), name: accounts.map((a) => a.name).join(", ") },
    gl, subledger, difference: round2(gl - subledger), link: "/reports/aged-analysis",
  };
};

const unallocatedReceipts = async (business) => {
  // the liability receipt overpayments post to — found from the receipts' own posting lines
  const accountIds = await FinancialLedgerEntry.distinct("accountId", {
    business, sourceTransactionType: { $in: ["receipt", "rent_payment", "payment"] }, "metadata.postingRole": "tenant_advance_liability",
  });
  if (!accountIds.length) return null;
  const [gl, rows, accounts] = await Promise.all([
    glNetByAccounts(business, accountIds),
    RentPayment.aggregate([
      { $match: { business, ledgerType: "receipts", isConfirmed: true, isCancelled: { $ne: true }, isReversed: { $ne: true }, reversalOf: null, postingStatus: "posted", "allocationSummary.unapplied": { $gt: 0 } } },
      { $group: { _id: null, total: { $sum: "$allocationSummary.unapplied" } } },
    ]),
    ChartOfAccount.find({ _id: { $in: accountIds } }).select("code name").lean(),
  ]);
  const glOwed = round2(-gl); // a liability: credit-normal
  const subledger = round2(rows[0]?.total || 0);
  return {
    key: "pms-unallocated-receipts", label: "Unallocated receipts vs receipt money not yet applied to a bill",
    account: { code: accounts.map((a) => a.code).join(", "), name: accounts.map((a) => a.name).join(", ") },
    gl: glOwed, subledger, difference: round2(glOwed - subledger), link: "/receipts",
  };
};

const landlordPayable = async (business) => {
  const payable = await resolveLandlordRemittancePayableAccount(business).catch(() => null);
  if (!payable?._id) return null;
  // the latest live statement of every property + landlord chain
  const statements = await ProcessedStatement.find({ business, status: { $ne: "reversed" } })
    .select("property landlord cutoffAt periodEnd closedAt balanceDue recoveryBalance isNegativeStatement")
    .sort({ cutoffAt: 1, closedAt: 1 }).lean();
  if (!statements.length) return null;
  const latest = new Map();
  for (const s of statements) latest.set(`${s.property}|${s.landlord}`, s);

  const entries = await FinancialLedgerEntry.find({ business, accountId: payable._id, status: "approved", reversalOf: null })
    .select("property landlord transactionDate statementPeriodEnd debit credit direction amount metadata.postingRole").lean();
  const owedOf = (e) => (e.credit != null || e.debit != null ? Number(e.credit || 0) - Number(e.debit || 0) : (e.direction === "credit" ? 1 : -1) * Number(e.amount || 0));

  let gl = 0, subledger = 0, chains = 0, off = 0;
  for (const [key, s] of latest) {
    const [property, landlord] = key.split("|");
    const cutoff = new Date(s.cutoffAt || s.periodEnd);
    // landlordPayableService.postLandlordPayable's own filter for "already on the account"
    const onAccount = entries
      .filter((e) => String(e.property) === property && String(e.landlord) === landlord)
      .filter((e) => new Date(e.transactionDate) <= cutoff || (e.metadata?.postingRole === "landlord_payable_reduction" && e.statementPeriodEnd && new Date(e.statementPeriodEnd) <= cutoff))
      .reduce((t, e) => t + owedOf(e), 0);
    const expected = Number(s.balanceDue || 0) > 0 ? Number(s.balanceDue) : -Number(s.recoveryBalance || 0);
    gl += onAccount;
    subledger += expected;
    chains += 1;
    if (Math.abs(round2(onAccount - expected)) >= 0.01) off += 1;
  }
  return {
    key: "pms-landlord-payable", label: `Landlord payable (2110) vs processed statements${off ? ` — ${off} of ${chains} property/landlord statements differ` : ""}`,
    account: { code: payable.code, name: payable.name }, gl: round2(gl), subledger: round2(subledger),
    difference: round2(gl - subledger), link: "/landlord/processed-statements",
  };
};

export const pmsReconciliations = async (bizId) => {
  const business = new mongoose.Types.ObjectId(String(bizId));
  const rows = await Promise.all([
    tenantReceivables(business).catch(() => null),
    unallocatedReceipts(business).catch(() => null),
    landlordPayable(business).catch(() => null),
  ]);
  return rows.filter(Boolean);
};
