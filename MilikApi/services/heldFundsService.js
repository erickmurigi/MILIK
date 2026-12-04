// Money in the company's cash and bank accounts that belongs to landlords and tenants.
import mongoose from "mongoose";
import ChartOfAccount from "../models/ChartOfAccount.js";
import CompanySettings from "../models/CompanySettings.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import Property from "../models/Property.js";
import RentPayment from "../models/RentPayment.js";
import Tenant from "../models/Tenant.js";
import TenantInvoice from "../models/TenantInvoice.js";
import Unit from "../models/Unit.js";
import { round2 } from "../utils/math.js";
import { creditExpr, debitExpr, REPORT_LEDGER_STATUSES } from "./ledgerExpressions.js";
import { getProfitRules } from "./moneyOwnership.js";
import { NOT_OPENING_BALANCE } from "./pmsDashboardService.js";
import { computeTenantDepositPositions, normalizeTenantDepositHolder } from "./tenantDepositService.js";

const allocatedTo = (cond) => ({
  $sum: {
    $map: {
      input: { $filter: { input: { $ifNull: ["$allocations", []] }, as: "row", cond } },
      as: "row",
      in: { $ifNull: ["$$row.appliedAmount", 0] },
    },
  },
});

// Rent, utilities and anything not yet matched to a bill belong to the landlord. Deposits are counted
// separately, and these charges are the company's own income.
const companyChargeCategories = async (business) => {
  const settings = await CompanySettings.findOne({ company: business }).select("incomeRules").lean();
  const charges = ["OTHER_CHARGE", "DEBIT_NOTE"];
  return settings?.incomeRules?.latePenaltyBeneficiary === "landlord" ? charges : [...charges, "LATE_PENALTY_CHARGE"];
};

// Properties that keep their own separate ledger: their money never enters the company's cash accounts.
const unitsOutsideTheBooks = async (business) =>
  Unit.distinct("_id", { property: { $in: await Property.distinct("_id", { business, accountLedgerType: /^(off|property.gl)/i }) } });

/**
 * Rent money in hand, property by property:
 *   rent and utilities received - fees taken - property costs - paid out to the landlord.
 * Processing a statement only moves the amount from the property's control account to Landlord Payable, so
 * those two legs cancel and the result is right before, during and after it. Worked out per property because
 * paying one landlord early doesn't reduce what is held for another.
 */
export const landlordFundsHeld = async (businessId) => {
  const business = new mongoose.Types.ObjectId(String(businessId));
  const [companyCharges, landlordCharges, outside, rules, accounts] = await Promise.all([
    companyChargeCategories(business),
    TenantInvoice.distinct("_id", { business, category: "OTHER_CHARGE", "metadata.chargeOwner": "landlord" }),
    unitsOutsideTheBooks(business),
    getProfitRules(business, null),
    ChartOfAccount.find({
      business,
      $or: [{ code: { $in: ["2110", "2150"] } }, { code: /^PCTRL-/ }, { type: "expense" }],
    }).select("code name type subGroup").lean(),
  ]);
  const accountById = new Map(accounts.map((a) => [String(a._id), a]));

  const [receipts, ledger] = await Promise.all([
    RentPayment.aggregate([
      {
        $match: {
          business,
          ledgerType: "receipts",
          isConfirmed: true,
          isCancelled: { $ne: true },
          isReversed: { $ne: true },
          reversalOf: null,
          postingStatus: { $in: [null, "", "posted"] },
          paidDirectToLandlord: { $ne: true },
          unit: { $nin: outside },
          ...NOT_OPENING_BALANCE,
        },
      },
      {
        $project: {
          unit: 1,
          held: {
            $subtract: ["$amount", allocatedTo({
              $or: [
                { $eq: ["$$row.category", "DEPOSIT_CHARGE"] },
                { $eq: ["$$row.priorityGroup", "deposit"] },
                { $and: [{ $in: ["$$row.category", companyCharges] }, { $not: [{ $in: ["$$row.invoice", landlordCharges] }] }] },
              ],
            })],
          },
        },
      },
      { $group: { _id: "$unit", held: { $sum: "$held" } } },
    ]),
    FinancialLedgerEntry.aggregate([
      {
        $match: {
          business,
          accountId: { $in: accounts.map((a) => a._id) },
          status: { $in: REPORT_LEDGER_STATUSES },
          sourceTransactionType: { $not: /^property_sale/ }, // Property Sales keeps buyer deposits on 2150 too
        },
      },
      { $group: { _id: { property: "$property", account: "$accountId", owner: rules.owner }, held: { $sum: { $subtract: [creditExpr, debitExpr] } } } },
    ]).allowDiskUse(true),
  ]);

  const units = await Unit.find({ _id: { $in: receipts.map((r) => r._id).filter(Boolean) } }).select("property").lean();
  const propertyOf = new Map(units.map((u) => [String(u._id), String(u.property || "")]));
  const held = new Map();
  let unassigned = 0; // postings with no property, e.g. a journal paying several landlords
  const add = (property, amount) => {
    if (property) held.set(property, (held.get(property) || 0) + amount);
    else unassigned += amount;
  };
  receipts.forEach((r) => add(propertyOf.get(String(r._id)), r.held));
  ledger.forEach(({ _id, held: amount }) => {
    const account = accountById.get(String(_id.account));
    if (account.type === "expense" && rules.isOwn(account, _id.owner)) return; // the company's own cost
    add(_id.property && String(_id.property), amount);
  });

  return Math.max(0, round2([...held.values()].reduce((sum, amount) => sum + Math.max(0, amount), unassigned)));
};

/** Deposits the company itself is keeping for tenants (not those passed on to the landlord). */
export const tenantDepositsHeld = async (businessId) => {
  const tenants = await Tenant.find({ business: businessId, unit: { $nin: await unitsOutsideTheBooks(businessId) } }).select("depositHeldBy").lean();
  const ids = tenants.filter((t) => normalizeTenantDepositHolder(t.depositHeldBy) !== "Landlord").map((t) => t._id);
  const positions = await computeTenantDepositPositions(businessId, ids);
  return round2([...positions.values()].reduce((sum, p) => sum + p.available, 0));
};
