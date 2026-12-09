// Whose money a ledger posting is (the company's own, or a landlord's), worked out once when it is posted
// and kept on the entry as `ownerKey`. Reports used to work this out from each entry's metadata every time
// they ran, which meant reading every full entry; with the answer on the entry, the Trial Balance, Balance
// Sheet and Income Statement can be summed straight from an index.
//
// Two answers depend on the company's settings (who gets late penalties and lease fees), so the key keeps
// them as "late_penalty" / "lease_fee" and reports resolve them with the settings at report time: changing
// a setting still changes every report at once, exactly as before.
//
// ledgerOwnerKey (JavaScript, used when posting) and ownerSwitch (MongoDB, used by reports for entries that
// have no key yet) are the same rules written twice; ledgerOwnerKey.test.js checks they always agree.

export const LANDLORD_VOUCHERS = ["landlord_maintenance", "landlord_other", "manager_property"];
export const OWNER_KEYS = ["company", "landlord", "by_account", "late_penalty", "lease_fee", "none"];

// ── MongoDB form ────────────────────────────────────────────────────────────────────────────────
// A reversal carries the original's details inside its metadata
const field = (name) => ({ $ifNull: [`$metadata.originalMetadata.${name}`, { $ifNull: [`$metadata.${name}`, ""] }] });
const category = { $ifNull: ["$metadata.reversedEntryCategory", "$category"] };
const is = (a, b) => ({ $eq: [a, b] });
export const LEASE_FEE_KEYS = ["lease_fee", "lease_agreement_fee"];
// company charge types are tagged billItemKey "charge:<code>" (chargeTypeService.js)
export const CHARGE_PREFIX = "charge:";
const landlordIf = (condition) => ({ $cond: [condition, "landlord", "company"] });

/** The owner rules as a MongoDB expression; `latePenalty`, `leaseFee` and `none` are what those cases yield. */
export const ownerSwitch = ({ latePenalty, leaseFee, none }) => {
  const from = (source) => is("$sourceTransactionType", source);
  return {
    $switch: {
      branches: [
        {
          case: { $and: [{ $in: ["$sourceTransactionType", ["invoice", "invoice_note"]] }, { $in: [category, ["RENT_INVOICE", "UTILITY_INVOICE"]] }] },
          then: "landlord",
        },
        { case: { $and: [from("invoice"), is(field("invoiceCategory"), "LATE_PENALTY_CHARGE")] }, then: latePenalty },
        // a lease fee is a lease fee however it was raised (Lease Fee page = "lease_fee", Add Tenant =
        // "lease_agreement_fee"; invoice or debit note) and follows the company's lease-fee rule
        { case: { $and: [{ $in: ["$sourceTransactionType", ["invoice", "invoice_note"]] }, { $in: [field("billItemKey"), LEASE_FEE_KEYS] }] }, then: leaseFee },
        { case: from("invoice"), then: landlordIf(is(field("chargeOwner"), "landlord")) },
        { case: { $and: [from("invoice_note"), is(field("billItemKey"), "late_payment")] }, then: latePenalty },
        // a note on a company charge type (service charge, parking...) belongs to the charge's owner
        {
          case: { $and: [from("invoice_note"), is({ $substrCP: [{ $toString: field("billItemKey") }, 0, CHARGE_PREFIX.length] }, CHARGE_PREFIX)] },
          then: landlordIf(is(field("chargeOwner"), "landlord")),
        },
        {
          case: from("invoice_note"),
          then: landlordIf({ $not: [{ $or: [{ $in: [field("billItemKey"), ["other_charge"]] }, is(field("includeInLandlordStatement"), false)] }] }),
        },
        { case: { $and: [from("payment_voucher"), is(field("voucherCategory"), "")] }, then: "by_account" }, // older vouchers
        { case: from("payment_voucher"), then: landlordIf({ $in: [field("voucherCategory"), LANDLORD_VOUCHERS] }) },
        { case: from("petty_cash_disbursement"), then: landlordIf(is(field("chargedToLandlord"), true)) },
        { case: from("expense_requisition"), then: landlordIf({ $ne: [{ $ifNull: ["$property", null] }, null] }) },
        { case: { $in: [field("statementBucket"), ["addition", "deduction"]] }, then: "landlord" }, // journals on a landlord's statement
      ],
      default: none, // journals, petty cash and other modules
    },
  };
};

/** The key as MongoDB computes it (for the backfill and the agreement test). */
export const ownerKeyExpression = ownerSwitch({ latePenalty: "late_penalty", leaseFee: "lease_fee", none: "none" });

/** A stored key resolved with this company's settings: what the reports group by. */
export const resolveOwnerKeyExpression = ({ latePenalty, leaseFee }) => ({
  $switch: {
    branches: [
      { case: { $eq: ["$ownerKey", "late_penalty"] }, then: latePenalty },
      { case: { $eq: ["$ownerKey", "lease_fee"] }, then: leaseFee },
      { case: { $eq: ["$ownerKey", "none"] }, then: null },
    ],
    default: "$ownerKey",
  },
});

// ── JavaScript form ─────────────────────────────────────────────────────────────────────────────
// MongoDB's $ifNull treats a missing field and null alike, as `??` does.
const read = (entry, name) => entry?.metadata?.originalMetadata?.[name] ?? entry?.metadata?.[name] ?? "";

/** The owner key of one posting (a plain object or a document). */
export const ledgerOwnerKey = (entry) => {
  const source = entry?.sourceTransactionType;
  const cat = entry?.metadata?.reversedEntryCategory ?? entry?.category ?? null;
  const landlordIfJs = (condition) => (condition ? "landlord" : "company");

  if ((source === "invoice" || source === "invoice_note") && (cat === "RENT_INVOICE" || cat === "UTILITY_INVOICE")) return "landlord";
  if (source === "invoice" && read(entry, "invoiceCategory") === "LATE_PENALTY_CHARGE") return "late_penalty";
  if ((source === "invoice" || source === "invoice_note") && LEASE_FEE_KEYS.includes(read(entry, "billItemKey"))) return "lease_fee";
  if (source === "invoice") return landlordIfJs(read(entry, "chargeOwner") === "landlord");
  if (source === "invoice_note" && read(entry, "billItemKey") === "late_payment") return "late_penalty";
  if (source === "invoice_note" && String(read(entry, "billItemKey")).startsWith(CHARGE_PREFIX)) {
    return landlordIfJs(read(entry, "chargeOwner") === "landlord");
  }
  if (source === "invoice_note") {
    const item = read(entry, "billItemKey");
    return landlordIfJs(!(item === "other_charge" || read(entry, "includeInLandlordStatement") === false));
  }
  if (source === "payment_voucher" && read(entry, "voucherCategory") === "") return "by_account";
  if (source === "payment_voucher") return landlordIfJs(LANDLORD_VOUCHERS.includes(read(entry, "voucherCategory")));
  if (source === "petty_cash_disbursement") return landlordIfJs(read(entry, "chargedToLandlord") === true);
  if (source === "expense_requisition") return landlordIfJs(entry?.property != null);
  const bucket = read(entry, "statementBucket");
  if (bucket === "addition" || bucket === "deduction") return "landlord";
  return "none";
};

/**
 * Recompute the key on entries whose owner details were changed after posting (e.g. a voucher charged to
 * a landlord). `Model` is FinancialLedgerEntry, passed in to keep this file free of model imports.
 */
export const refreshLedgerOwnerKeys = async (Model, filter) => {
  const rows = await Model.find(filter)
    .select("sourceTransactionType category property metadata ownerKey")
    .lean();
  const ops = rows
    .map((row) => ({ row, key: ledgerOwnerKey(row) }))
    .filter(({ row, key }) => row.ownerKey !== key)
    .map(({ row, key }) => ({ updateOne: { filter: { _id: row._id }, update: { $set: { ownerKey: key } } } }));
  if (ops.length) await Model.collection.bulkWrite(ops, { ordered: false });
  return ops.length;
};
