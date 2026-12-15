// Car Wash document numbers — every Car Wash record type numbered the same way, on the shared
// counter (utils/sequenceService.nextPrefixedNumber): CWJ00001, CWD0001, CWE0001 …
//
// Replaces the old per-file generators (CW-20261214-0052 style): those used the UTC date (wrong
// between midnight and 03:00 in Nairobi), restarted daily and read-the-latest-then-add-one (two
// cashiers saving together collided). Old numbers are never touched; the counter for each type
// starts from the number of records the company already has, so numbering carries on.
import Company from "../../../models/Company.js";
import { cleanPrefix, nextPrefixedNumber } from "../../../utils/sequenceService.js";
import CarWashJob from "../models/CarWashJob.js";
import CarWashDeposit from "../models/CarWashDeposit.js";
import CarWashExpense from "../models/CarWashExpense.js";
import CarWashCommissionPayout from "../models/CarWashCommissionPayout.js";
import CarWashStaffSaving from "../models/CarWashStaffSaving.js";
import CarWashCreditAccount from "../models/CarWashCreditAccount.js";
import CarWashAccountStatement from "../models/CarWashAccountStatement.js";

// kind → default prefix, padding, and where its numbers live. Jobs are high volume → 5 digits.
export const CARWASH_NUMBER_TYPES = {
  job:              { prefix: "CWJ", pad: 5, label: "Job",               Model: CarWashJob,              field: "jobNumber" },
  deposit:          { prefix: "CWD", pad: 4, label: "Deposit",           Model: CarWashDeposit,          field: "depositNumber" },
  expense:          { prefix: "CWE", pad: 4, label: "Expense",           Model: CarWashExpense,          field: "expenseNumber" },
  commissionPayout: { prefix: "CWP", pad: 4, label: "Commission payout", Model: CarWashCommissionPayout, field: "payoutNumber" },
  savingsPayout:    { prefix: "CWS", pad: 4, label: "Savings payout",    Model: CarWashStaffSaving,      field: "savingsPayoutNumber",
                      seedFilter: { type: "disbursement", savingsPayoutNumber: { $nin: ["", null] } } },
  creditAccount:    { prefix: "CWA", pad: 4, label: "Credit account",    Model: CarWashCreditAccount,    field: "accountNumber" },
  statement:        { prefix: "CWT", pad: 4, label: "Account statement", Model: CarWashAccountStatement, field: "statementNumber" },
};

export const CARWASH_PREFIX_DEFAULTS = Object.fromEntries(
  Object.entries(CARWASH_NUMBER_TYPES).map(([kind, t]) => [kind, t.prefix])
);

// The company's prefixes, each cleaned and falling back to the default (same rule as PMS prefixes).
export const getCarWashPrefixes = async (business) => {
  const company = await Company.findById(business).select("carwashSettings.numberPrefixes").lean();
  const saved = company?.carwashSettings?.numberPrefixes || {};
  const out = {};
  for (const [kind, fallback] of Object.entries(CARWASH_PREFIX_DEFAULTS)) out[kind] = cleanPrefix(saved[kind], fallback);
  return out;
};

export const nextCarWashNumber = async (business, kind) => {
  const type = CARWASH_NUMBER_TYPES[kind];
  if (!type) throw new Error(`Unknown Car Wash number type: ${kind}`);
  const prefixes = await getCarWashPrefixes(business);
  return nextPrefixedNumber({
    business,
    key: `carwash.${kind}`,
    prefix: prefixes[kind],
    pad: type.pad,
    Model: type.Model,
    field: type.field,
    seed: () => type.Model.countDocuments({ business, ...(type.seedFilter || {}) }),
  });
};
