import mongoose from "mongoose";

/**
 * SaleBuyerStatementLine: immutable line items within a SaleBuyerStatement. Freely replaceable while
 * the parent statement is "draft" (regenerate = delete + reinsert); frozen once approved. Debit =
 * an obligation accrued (purchase price or an additional charge — the buyer now owes more); credit =
 * a payment allocation (the buyer paid some of it off) — opposite sense from SaleOwnerStatementLine,
 * where credit is money coming IN to the owner.
 */

const LINE_CATEGORIES = ["purchase_price_accrual", "charge_accrual", "payment_allocation"];

const saleBuyerStatementLineSchema = new mongoose.Schema(
  {
    statement: { type: mongoose.Schema.Types.ObjectId, ref: "SaleBuyerStatement", required: true },
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: "SaleBuyer", required: true },
    deal: { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal", required: true },
    transactionDate: { type: Date, required: true },
    category: { type: String, enum: LINE_CATEGORIES, required: true, index: true },
    // "purchase_price" for the price itself, or the specific SaleSettings.saleChargeTypes code for a
    // charge_accrual/payment_allocation line — null only for rows that predate this field (none should
    // exist, every line here always sets it, but kept nullable for schema-evolution safety).
    chargeType: { type: String, default: null, trim: true },
    description: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, min: 0 },
    direction: { type: String, enum: ["debit", "credit"], required: true },
    runningBalance: { type: Number, required: true },
    sourceTransactionType: { type: String, default: null, trim: true },
    sourceTransactionId: { type: String, default: null, trim: true },
    lineNumber: { type: Number, required: true, min: 1 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

saleBuyerStatementLineSchema.index({ statement: 1, lineNumber: 1 }, { unique: true });
saleBuyerStatementLineSchema.index({ business: 1, statement: 1, transactionDate: 1 });
saleBuyerStatementLineSchema.index({ business: 1, buyer: 1 });
saleBuyerStatementLineSchema.index({ business: 1, deal: 1 });

saleBuyerStatementLineSchema.virtual("signedAmount").get(function () {
  return this.direction === "debit" ? Math.abs(this.amount) : -Math.abs(this.amount);
});

const blockIfApproved = async function (next) {
  const line = await this.model.findOne(this.getQuery()).select("statement").lean();
  if (!line) return next();
  const stmt = await mongoose.model("SaleBuyerStatement").findById(line.statement).select("status").lean();
  if (stmt?.status === "approved") return next(new Error("SaleBuyerStatementLine is immutable once its statement is approved."));
  next();
};
saleBuyerStatementLineSchema.pre("findOneAndUpdate", blockIfApproved);
saleBuyerStatementLineSchema.pre("updateOne", blockIfApproved);
saleBuyerStatementLineSchema.pre("findOneAndDelete", blockIfApproved);

export { LINE_CATEGORIES };
export default mongoose.model("SaleBuyerStatementLine", saleBuyerStatementLineSchema);
