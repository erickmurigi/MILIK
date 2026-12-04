// VAT a managing company collects on a landlord's rent or utilities belongs to the landlord, who pays it to KRA.
import mongoose from "mongoose";
import ChartOfAccount from "../models/ChartOfAccount.js";
import Company from "../models/Company.js";
import CompanySettings from "../models/CompanySettings.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import TenantInvoice from "../models/TenantInvoice.js";
import { isSelfManagingLandlordCompany } from "../utils/companyModules.js";
import { round2 } from "../utils/math.js";
import { aggregateChartOfAccountBalances } from "./chartAccountAggregationService.js";
import { resolveChargeOwner } from "./incomeOwnershipService.js";
import { creditExpr, debitExpr, REPORT_LEDGER_STATUSES } from "./ledgerExpressions.js";
import { postEntries } from "./ledgerPostingService.js";
import { getCompanyTaxConfiguration } from "./taxCalculationService.js";

const ownershipRules = async (business) => {
  const [company, settings] = await Promise.all([
    Company.findById(business).select("companyMode").lean(),
    CompanySettings.findOne({ company: business }).select("incomeRules").lean(),
  ]);
  return { selfManaging: isSelfManagingLandlordCompany(company), incomeRules: settings?.incomeRules || {} };
};

export const isLandlordVat = async (invoice) => {
  const { selfManaging, incomeRules } = await ownershipRules(invoice.business);
  return !selfManaging && resolveChargeOwner({ invoice, incomeRules }) === "landlord";
};

/**
 * Moves landlords' VAT that older invoices recorded as the company's debt to KRA. Left alone when the account holds
 * less than that, because the company has then already paid some of it to KRA and must recover it from landlords.
 */
export const moveLandlordVat = async ({ business, userId, apply = false }) => {
  const { selfManaging, incomeRules } = await ownershipRules(business);
  if (selfManaging) return { amount: 0, invoices: 0 };
  // Looked up directly: the usual lookup creates missing accounts, and a preview must not change anything
  const code = (await getCompanyTaxConfiguration(business))?.taxSettings?.outputVatAccountCode || "2140";
  const vat = await ChartOfAccount.findOne({ business, code }).select("_id").lean();
  if (!vat) return { amount: 0, invoices: 0 };
  const ledger = { business: new mongoose.Types.ObjectId(String(business)), accountId: vat._id, status: { $in: REPORT_LEDGER_STATUSES } };
  const net = { $sum: { $subtract: [creditExpr, debitExpr] } };
  const [byInvoice, [account]] = await Promise.all([
    FinancialLedgerEntry.aggregate([
      { $match: { ...ledger, sourceTransactionType: "invoice" } },
      { $group: { _id: "$sourceTransactionId", amount: net } },
      { $match: { amount: { $gt: 0.005 } } },
    ]).allowDiskUse(true),
    FinancialLedgerEntry.aggregate([{ $match: ledger }, { $group: { _id: null, balance: net } }]),
  ]);
  const amountOf = new Map(byInvoice.map((r) => [String(r._id), round2(r.amount)]));
  const invoices = (await TenantInvoice.find({ _id: { $in: [...amountOf.keys()].filter((id) => mongoose.isValidObjectId(id)) }, business })
    .select("business property landlord tenant unit category metadata chartAccount invoiceNumber invoiceDate bookingDate").lean())
    .filter((invoice) => resolveChargeOwner({ invoice, incomeRules }) === "landlord");

  const amount = round2(invoices.reduce((sum, i) => sum + amountOf.get(String(i._id)), 0));
  const result = { amount, invoices: invoices.length, alreadyPaid: Math.max(0, round2(amount - (account?.balance || 0))), failed: [] };
  if (!apply || !amount || result.alreadyPaid) return result;

  const touched = new Set([String(vat._id)]);
  for (const invoice of invoices) {
    const date = invoice.bookingDate || invoice.invoiceDate;
    // Filed under the invoice itself, so reversing the invoice later reverses this too
    const leg = {
      business, property: invoice.property, landlord: invoice.landlord, tenant: invoice.tenant, unit: invoice.unit,
      sourceTransactionType: "invoice", sourceTransactionId: String(invoice._id), transactionDate: date,
      statementPeriodStart: date, statementPeriodEnd: date,
      category: invoice.category === "UTILITY_CHARGE" ? "UTILITY_INVOICE" : invoice.category === "RENT_CHARGE" ? "RENT_INVOICE" : "ADJUSTMENT",
      amount: amountOf.get(String(invoice._id)), journalGroupId: new mongoose.Types.ObjectId(), payer: "tenant", receiver: "landlord",
      notes: `Landlord's VAT — ${invoice.invoiceNumber}`,
      metadata: { ...(invoice.metadata || {}), invoiceCategory: invoice.category, invoiceNumber: invoice.invoiceNumber, includeInLandlordStatement: false, postingRole: "landlord_vat" },
      createdBy: userId, approvedBy: userId, approvedAt: new Date(), status: "approved",
    };
    try {
      await postEntries([{ ...leg, accountId: vat._id, direction: "debit" }, { ...leg, accountId: invoice.chartAccount, direction: "credit" }]);
      touched.add(String(invoice.chartAccount));
    } catch (error) {
      result.failed.push(`${invoice.invoiceNumber}: ${error.message}`);
    }
  }
  await aggregateChartOfAccountBalances(business, [...touched]);
  return result;
};
