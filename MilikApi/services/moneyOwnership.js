// Whose income or cost a posting is: the company's own, or a landlord's it manages property for. Reports use
// this so landlords' rent and repairs never count as the company's profit, whichever account they were put on,
// and the company's own fees always do.
import CompanySettings from "../models/CompanySettings.js";
import {
  isOperatingExpenseAccount, isOperatingIncomeAccount, isSelfManagingLandlordExpenseAccount, isSelfManagingLandlordIncomeAccount,
} from "../utils/accountClassifiers.js";
import { isSelfManagingLandlordCompany } from "../utils/companyModules.js";

const LANDLORD_VOUCHERS = ["landlord_maintenance", "landlord_other", "manager_property"];

// A reversal carries the original's details inside its metadata
const field = (name) => ({ $ifNull: [`$metadata.originalMetadata.${name}`, { $ifNull: [`$metadata.${name}`, ""] }] });
const category = { $ifNull: ["$metadata.reversedEntryCategory", "$category"] };
const is = (a, b) => ({ $eq: [a, b] });
const landlordIf = (condition) => ({ $cond: [condition, "landlord", "company"] });

// Mirrors resolveChargeOwner and the landlord statement's rules for debit and credit notes.
const ownerExpression = ({ latePenaltyBeneficiary, leaseFeeBeneficiary }) => {
  const latePenalty = latePenaltyBeneficiary === "landlord" ? "landlord" : "company";
  const leaseFee = leaseFeeBeneficiary === "landlord" ? "landlord" : "company";
  const from = (source) => is("$sourceTransactionType", source);
  return {
    $switch: {
      branches: [
        {
          case: { $and: [{ $in: ["$sourceTransactionType", ["invoice", "invoice_note"]] }, { $in: [category, ["RENT_INVOICE", "UTILITY_INVOICE"]] }] },
          then: "landlord",
        },
        { case: { $and: [from("invoice"), is(field("invoiceCategory"), "LATE_PENALTY_CHARGE")] }, then: latePenalty },
        { case: { $and: [from("invoice"), is(field("billItemKey"), "lease_fee")] }, then: leaseFee },
        { case: from("invoice"), then: landlordIf(is(field("chargeOwner"), "landlord")) },
        { case: { $and: [from("invoice_note"), is(field("billItemKey"), "late_payment")] }, then: latePenalty },
        {
          case: from("invoice_note"),
          then: landlordIf({ $not: [{ $or: [{ $in: [field("billItemKey"), ["lease_fee", "other_charge"]] }, is(field("includeInLandlordStatement"), false)] }] }),
        },
        { case: { $and: [from("payment_voucher"), is(field("voucherCategory"), "")] }, then: "by_account" }, // older vouchers
        { case: from("payment_voucher"), then: landlordIf({ $in: [field("voucherCategory"), LANDLORD_VOUCHERS] }) },
        { case: from("petty_cash_disbursement"), then: landlordIf(is(field("chargedToLandlord"), true)) },
        { case: from("expense_requisition"), then: landlordIf({ $ne: [{ $ifNull: ["$property", null] }, null] }) },
        { case: { $in: [field("statementBucket"), ["addition", "deduction"]] }, then: "landlord" }, // journals on a landlord's statement
      ],
      default: null, // journals, petty cash and other modules
    },
  };
};

/** { selfManaging, owner, isOwn }: group postings by `owner`, then ask isOwn(account, owner). */
export const getProfitRules = async (businessId, company) => {
  if (isSelfManagingLandlordCompany(company)) {
    return {
      selfManaging: true,
      owner: { $literal: null },
      isOwn: (account) => (account.type === "income" ? isSelfManagingLandlordIncomeAccount(account) : isSelfManagingLandlordExpenseAccount(account)),
    };
  }
  const settings = await CompanySettings.findOne({ company: businessId }).select("incomeRules").lean();
  return {
    selfManaging: false,
    owner: ownerExpression(settings?.incomeRules || {}),
    isOwn: (account, owner) => {
      if (owner === "company" || owner === "landlord") return owner === "company";
      if (account.type === "income") return isOperatingIncomeAccount(account);
      // A cost is the landlord's only when it is charged to them, whatever account it sits on
      return owner === "by_account" ? isOperatingExpenseAccount(account) : true;
    },
  };
};

/** Accounts that only track landlords' money while it passes through, never the company's own position. */
export const isPassThroughAccount = (account) => /^PCTRL-/.test(account.code || "") || account.subGroup === "Memo Accounts";
