// One-time backfill: every landlord recovery recorded on a processed statement BEFORE recoveries started
// creating landlord receipts gets its "statement_recovery" landlord receipt now, so it shows in Landlord
// Receipts and can be reversed there.
//
// Posts NOTHING to the ledger: the receipt points at the recovery's existing two legs. It also stamps the
// receipt number on those legs (metadata.landlordReceiptNumber) and re-syncs the statement so its
// Recovery History row shows the number. Skips reversed recoveries and reversed statements, and any
// recovery that already has a receipt (safe to run twice).
//
// Usage:
//   node scripts/backfillRecoveryReceipts.js                 (preview, all companies)
//   node scripts/backfillRecoveryReceipts.js --apply
//   add --company=<companyId> to limit to one company
import mongoose from "mongoose";
import dotenv from "dotenv";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import LandlordReceipt from "../models/LandlordReceipt.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import Company from "../models/Company.js";
import { generateReceiptNumber } from "../controllers/propertyController/landlordReceipts.js";
import { syncProcessedStatementSettlementState } from "../services/processedStatementSettlementService.js";

dotenv.config();

const APPLY = process.argv.includes("--apply");
const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};
const METHODS = ["bank_transfer", "mobile_money", "cash", "check", "credit_card"];

// Posted ledger entries are immutable; the receipt number is a reference label only (no amount,
// account or date changes), stamped through the sanctioned internal bypass.
const stampLegs = (business, recoveryEntryId, receiptNumber) =>
  FinancialLedgerEntry.updateMany(
    { business, sourceTransactionType: "processed_statement_payment", sourceTransactionId: recoveryEntryId },
    { $set: { "metadata.landlordReceiptNumber": receiptNumber } },
    { _bypassImmutability: true }
  );

async function main() {
  const mongoUrl = process.env.MONGO_URL || process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGO_URL is required.");
  await mongoose.connect(mongoUrl);

  const companyId = getArg("company");
  const legFilter = {
    sourceTransactionType: "processed_statement_payment",
    status: "approved",
    reversalOf: null,
    "metadata.postingKind": "landlord_recovery",
    "metadata.postingRole": "cashbook_inflow",
    ...(companyId ? { business: new mongoose.Types.ObjectId(companyId) } : {}),
  };
  const cashLegs = await FinancialLedgerEntry.find(legFilter).sort({ transactionDate: 1 }).lean();
  console.log(`${APPLY ? "APPLYING" : "PREVIEW"} — ${cashLegs.length} active recovery posting(s) found.\n`);

  const companyNames = new Map();
  let created = 0, skipped = 0;
  const touchedStatements = new Set();

  for (const leg of cashLegs) {
    const recoveryEntryId = String(leg.sourceTransactionId);
    const statementId = String(leg.metadata?.processedStatementId || "");
    const existing = await LandlordReceipt.findOne({ business: leg.business, category: "statement_recovery", "metadata.recoveryEntryId": recoveryEntryId }).select("receiptNumber metadata").lean();
    if (existing) {
      // Created by an earlier run that stopped before stamping the ledger entries: finish it
      if (!leg.metadata?.landlordReceiptNumber && existing.receiptNumber) {
        console.log(`  finishing ${existing.receiptNumber} (receipt existed, ledger entries not yet stamped)`);
        if (APPLY) {
          await stampLegs(leg.business, recoveryEntryId, existing.receiptNumber);
          if (existing.metadata?.processedStatementId) touchedStatements.add(`${leg.business}|${existing.metadata.processedStatementId}`);
        }
        created += 1;
        continue;
      }
      skipped += 1;
      continue;
    }
    const statement = statementId ? await ProcessedStatement.findOne({ _id: statementId, business: leg.business }).lean() : null;
    if (!statement || statement.status === "reversed") { skipped += 1; continue; }

    const otherLeg = await FinancialLedgerEntry.findOne({
      business: leg.business, sourceTransactionType: "processed_statement_payment", sourceTransactionId: recoveryEntryId,
      status: "approved", reversalOf: null, _id: { $ne: leg._id },
    }).select("_id").lean();

    if (!companyNames.has(String(leg.business))) {
      const c = await Company.findById(leg.business).select("companyName").lean();
      companyNames.set(String(leg.business), c?.companyName || String(leg.business));
    }
    const stmtRef = statement.sourceStatementNumber || `Statement ${String(statement._id).slice(-6)}`;
    const amount = Number(leg.debit || leg.amount || 0);
    const method = METHODS.includes(leg.metadata?.paymentMethod) ? leg.metadata.paymentMethod : "bank_transfer";

    console.log(`  ${companyNames.get(String(leg.business))} · ${stmtRef} · KES ${amount.toLocaleString("en-KE")} · ${new Date(leg.transactionDate).toISOString().slice(0, 10)}`);
    if (!APPLY) { created += 1; continue; }

    const receiptNumber = await generateReceiptNumber(leg.business);
    await LandlordReceipt.create({
      business: leg.business,
      landlord: statement.landlord,
      property: statement.property,
      receiptNumber,
      receiptDate: leg.transactionDate,
      amount,
      category: "statement_recovery",
      paymentMethod: method,
      cashbook: leg.metadata?.cashbook || "Cashbook",
      referenceNumber: leg.metadata?.referenceNumber || receiptNumber,
      narration: `Landlord recovery — ${stmtRef}`,
      linkedDocumentType: "processed_statement",
      linkedDocumentId: String(statement._id),
      linkedDocumentRef: stmtRef,
      status: "posted",
      postedBy: leg.createdBy || null,
      postedAt: leg.createdAt || new Date(),
      journalGroupId: leg.journalGroupId || null,
      ledgerEntries: [leg._id, ...(otherLeg ? [otherLeg._id] : [])],
      metadata: { recoveryEntryId, processedStatementId: String(statement._id), backfilled: true },
      createdBy: leg.createdBy || null,
    });
    await stampLegs(leg.business, recoveryEntryId, receiptNumber);
    console.log(`    → created ${receiptNumber}`);
    touchedStatements.add(`${leg.business}|${statement._id}`);
    created += 1;
  }

  if (APPLY) {
    for (const key of touchedStatements) {
      const [businessId, statementId] = key.split("|");
      await syncProcessedStatementSettlementState({ statementId, businessId });
    }
  }

  console.log(`\n${APPLY ? "Created" : "Would create"} ${created} receipt(s); skipped ${skipped} (already have one, or statement reversed).`);
  if (!APPLY && created) console.log("Run again with --apply to create them.");
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
