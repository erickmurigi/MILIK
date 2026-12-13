// Repairs payment-voucher postings unbalanced by the multi-line bug (fixed 11 Dec 2026): a voucher whose
// lines went to more than one expense (or payable) account posted the voucher TOTAL on every debit and
// payable leg instead of each group's own share, so its journal didn't balance and the trial balance was
// off. Each leg is set back to its group's amount, worked out from the voucher's lines exactly as posting
// does. Only vouchers still in force are touched: a reversed one's wrong legs and their reversal cancel
// out in every balance. Preview unless `apply`. Returns one line per affected voucher.
import mongoose from "mongoose";
import PaymentVoucher from "../models/PaymentVoucher.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import { aggregateChartOfAccountBalances } from "./chartAccountAggregationService.js";

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
// the same set paymentVoucher.js posts to its default (control) account whatever the lines say
const CONTROL_ACCOUNT_CATEGORIES = new Set(["landlord_maintenance", "landlord_other", "landlord_remittance", "deposit_refund", "sale_owner_expense"]);

// settlement (payment) legs posted into the same journal group; the bug never touched them
const SETTLEMENT_ROLES = new Set(["liability_settlement", "cashbook_outflow", "wht_payable"]);

export const repairUnbalancedVoucherAccruals = async ({ business, apply = false }) => {
  const businessId = new mongoose.Types.ObjectId(String(business));
  const vouchers = await PaymentVoucher.find({ business: businessId, "lines.1": { $exists: true }, journalGroupId: { $ne: null } })
    .select("voucherNo category amount lines liabilityAccount journalGroupId status").lean();
  const out = [];
  const touched = new Set();
  for (const v of vouchers) {
    const legs = await FinancialLedgerEntry.find({
      business: businessId, sourceTransactionType: "payment_voucher", sourceTransactionId: String(v._id), journalGroupId: v.journalGroupId,
    }).lean();
    if (!legs.length) continue;
    const dr = r2(legs.filter((l) => l.direction === "debit").reduce((s, l) => s + Number(l.amount || 0), 0));
    const cr = r2(legs.filter((l) => l.direction === "credit").reduce((s, l) => s + Number(l.amount || 0), 0));
    if (Math.abs(dr - cr) < 0.01) continue;
    if (legs.some((l) => l.status === "reversed")) {
      out.push({ voucherNo: v.voucherNo, debits: dr, credits: cr, action: "reversed — cancelled out, left as is" });
      continue;
    }

    const controlled = CONTROL_ACCOUNT_CATEGORIES.has(v.category);
    const lineAccounts = new Set(v.lines.filter((l) => l.expenseAccount && !controlled).map((l) => String(l.expenseAccount)));
    const expected = new Map();
    for (const leg of legs) {
      let share;
      if (SETTLEMENT_ROLES.has(leg.metadata?.postingRole)) {
        share = Number(leg.amount || 0); // payment legs share the journal group but were always right
      } else if (leg.direction === "debit") {
        const ownAccount = lineAccounts.has(String(leg.accountId));
        share = v.lines
          .filter((l) => (ownAccount ? String(l.expenseAccount) === String(leg.accountId) : !(l.expenseAccount && !controlled)))
          .filter((l) => !l.property || String(l.property) === String(leg.property || ""))
          .reduce((s, l) => s + Math.abs(Number(l.amount || 0)), 0);
      } else if (leg.metadata?.postingRole === "liability_accrual") {
        share = v.lines
          .filter((l) => String(l.payableAccount || v.liabilityAccount) === String(leg.accountId))
          .reduce((s, l) => s + Math.abs(Number(l.amount || 0)), 0);
      } else {
        share = Number(leg.amount || 0); // not a leg this bug touched
      }
      expected.set(String(leg._id), r2(share));
    }
    const newDr = r2(legs.filter((l) => l.direction === "debit").reduce((s, l) => s + expected.get(String(l._id)), 0));
    const newCr = r2(legs.filter((l) => l.direction === "credit").reduce((s, l) => s + expected.get(String(l._id)), 0));
    // the accrual's own debits (payment legs excluded) must come back to the voucher total
    const accrualDr = r2(legs.filter((l) => l.direction === "debit" && !SETTLEMENT_ROLES.has(l.metadata?.postingRole))
      .reduce((s, l) => s + expected.get(String(l._id)), 0));
    if (Math.abs(newDr - newCr) >= 0.01 || Math.abs(accrualDr - r2(v.amount)) >= 0.01) {
      out.push({ voucherNo: v.voucherNo, debits: dr, credits: cr, action: "can't be worked out from its lines — check by hand" });
      continue;
    }
    const changes = legs.filter((l) => Math.abs(Number(l.amount || 0) - expected.get(String(l._id))) >= 0.01);
    if (apply) {
      for (const leg of changes) {
        const amount = expected.get(String(leg._id));
        await FinancialLedgerEntry.collection.updateOne({ _id: leg._id }, {
          $set: {
            amount, debit: leg.direction === "debit" ? amount : 0, credit: leg.direction === "credit" ? amount : 0,
            "metadata.repairedFromAmount": leg.amount, "metadata.repairedAt": new Date(),
          },
        });
        touched.add(String(leg.accountId));
      }
    }
    out.push({ voucherNo: v.voucherNo, debits: dr, credits: cr, action: `${apply ? "fixed" : "would fix"} ${changes.length} leg(s) → ${newDr} each side` });
  }
  if (apply && touched.size) await aggregateChartOfAccountBalances(businessId, [...touched]);
  return out;
};
