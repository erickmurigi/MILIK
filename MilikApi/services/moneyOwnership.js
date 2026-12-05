// Whose income or cost a posting is: the company's own, or a landlord's it manages property for. Reports use
// this so landlords' rent and repairs never count as the company's profit, whichever account they were put on,
// and the company's own fees always do.
import CompanySettings from "../models/CompanySettings.js";
import {
  isOperatingExpenseAccount, isOperatingIncomeAccount, isSelfManagingLandlordExpenseAccount, isSelfManagingLandlordIncomeAccount,
} from "../utils/accountClassifiers.js";
import { isSelfManagingLandlordCompany } from "../utils/companyModules.js";
import mongoose from "mongoose";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import { ownerSwitch, resolveOwnerKeyExpression } from "./ledgerOwnerKey.js";

// Mirrors resolveChargeOwner and the landlord statement's rules for debit and credit notes (see ledgerOwnerKey.js).
const ownerExpression = ({ latePenaltyBeneficiary, leaseFeeBeneficiary }) => ownerSwitch({
  latePenalty: latePenaltyBeneficiary === "landlord" ? "landlord" : "company",
  leaseFee: leaseFeeBeneficiary === "landlord" ? "landlord" : "company",
  none: null,
});

// Every entry posted through the app carries its owner key. While a company still has older entries without
// one (before the backfill), reports work the owner out from each entry's metadata, as they always did.
const hasEntriesWithoutOwnerKey = (businessId) =>
  FinancialLedgerEntry.exists({ business: new mongoose.Types.ObjectId(String(businessId)), ownerKey: null });

/** { selfManaging, owner, isOwn }: group postings by `owner`, then ask isOwn(account, owner). */
export const getProfitRules = async (businessId, company) => {
  if (isSelfManagingLandlordCompany(company)) {
    return {
      selfManaging: true,
      owner: { $literal: null },
      isOwn: (account) => (account.type === "income" ? isSelfManagingLandlordIncomeAccount(account) : isSelfManagingLandlordExpenseAccount(account)),
    };
  }
  const [settings, missingKeys] = await Promise.all([
    CompanySettings.findOne({ company: businessId }).select("incomeRules").lean(),
    hasEntriesWithoutOwnerKey(businessId),
  ]);
  const incomeRules = settings?.incomeRules || {};
  return {
    selfManaging: false,
    // with every entry keyed, reports group by a plain field and can be summed from an index
    owner: missingKeys
      ? ownerExpression(incomeRules)
      : resolveOwnerKeyExpression({
          latePenalty: incomeRules.latePenaltyBeneficiary === "landlord" ? "landlord" : "company",
          leaseFee: incomeRules.leaseFeeBeneficiary === "landlord" ? "landlord" : "company",
        }),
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
