// Property Sales sub-ledgers against the GL control accounts they feed (Accounts → Ledger Diagnostics,
// via services/glHealthChecks.js). Each figure comes from the same calculation the module's own screens
// use, so a difference here is a real gap between the books and the module, never a definition mismatch.
//   1314 Advocate Trust Receivable  = money still held in advocates' trust, per deal
//                                     (collected into trust − paid out of trust: broker, owner, agency)
//   1315 Agency Commission Receivable = deposit-only commission owners still owe
//                                     (receivable − received − written off) − money received on account
// Only reported for a company that has ever posted to the account (a zero is worth confirming too). Accounts are looked up (never created): an
// accounting-default override wins, then the system code.
import mongoose from "mongoose";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import SaleSettings from "../models/SaleSettings.js";
import SalePayment from "../models/SalePayment.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import SaleCommissionReceipt from "../models/SaleCommissionReceipt.js";
import { dealAdvocateTrustBalances } from "./dealProgress.js";
import { round2 } from "../../../utils/math.js";

const REPORT_STATUSES = ["approved", "reversed"];

const findAccount = async (business, code, overrides) => {
  const overrideId = overrides?.get ? overrides.get(code) : overrides?.[code];
  if (overrideId) {
    const byOverride = await ChartOfAccount.findOne({ _id: overrideId, business }).select("_id code name").lean();
    if (byOverride) return byOverride;
  }
  return ChartOfAccount.findOne({ business, code }).select("_id code name").lean();
};

// debit − credit over every posted line (a reversal posts its own opposite line, so both count)
const glNet = async (business, accountId) => {
  const [row] = await FinancialLedgerEntry.aggregate([
    { $match: { business, accountId, status: { $in: REPORT_STATUSES } } },
    { $group: { _id: null, debit: { $sum: { $ifNull: ["$debit", 0] } }, credit: { $sum: { $ifNull: ["$credit", 0] } } } },
  ]);
  return round2((row?.debit || 0) - (row?.credit || 0));
};

export const propertySaleReconciliations = async (bizId) => {
  const business = new mongoose.Types.ObjectId(String(bizId));
  const settings = await SaleSettings.findOne({ business }).select("accountingDefaults").lean();
  const overrides = settings?.accountingDefaults || {};
  const [trustAccount, receivableAccount] = await Promise.all([
    findAccount(business, "1314", overrides),
    findAccount(business, "1315", overrides),
  ]);
  const out = [];

  if (trustAccount) {
    // every deal that ever took trust money: one whose trust payments were all voided can still have payouts
    const dealIds = await SalePayment.distinct("deal", { business, collectionMethod: "advocate_trust" });
    const [balances, gl] = await Promise.all([dealAdvocateTrustBalances(business, dealIds), glNet(business, trustAccount._id)]);
    if (dealIds.length || (await FinancialLedgerEntry.exists({ business, accountId: trustAccount._id }))) {
      const subledger = round2([...balances.values()].reduce((s, b) => s + Number(b.available || 0), 0));
      out.push({
        key: "sale-advocate-trust", label: "Advocate trust receivable vs money still in advocates' trust",
        account: { code: trustAccount.code, name: trustAccount.name }, gl, subledger,
        difference: round2(gl - subledger), link: "/sale/advocates",
      });
    }
  }

  if (receivableAccount) {
    const [owed, onAccount, gl] = await Promise.all([
      SaleOwnerCommission.aggregate([
        { $match: { business, collectionMode: "deposit_only", status: "approved", collectionStatus: { $in: ["earned", "partly_paid"] } } },
        { $group: { _id: null, count: { $sum: 1 }, outstanding: { $sum: { $subtract: [{ $ifNull: ["$receivableAmount", 0] }, { $add: [{ $ifNull: ["$receivedAmount", 0] }, { $ifNull: ["$writtenOffAmount", 0] }] }] } } } },
      ]),
      SaleCommissionReceipt.aggregate([
        { $match: { business, status: "active", unallocatedAmount: { $gt: 0.005 } } },
        { $group: { _id: null, total: { $sum: "$unallocatedAmount" } } },
      ]),
      glNet(business, receivableAccount._id),
    ]);
    if (owed[0]?.count || (await FinancialLedgerEntry.exists({ business, accountId: receivableAccount._id }))) {
      const subledger = round2((owed[0]?.outstanding || 0) - (onAccount[0]?.total || 0));
      out.push({
        key: "sale-agency-receivable", label: "Agency commission receivable vs commission owners still owe",
        account: { code: receivableAccount.code, name: receivableAccount.name }, gl, subledger,
        difference: round2(gl - subledger), link: "/sale/reports/commission-receivable",
      });
    }
  }
  return out;
};
