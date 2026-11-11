import mongoose from "mongoose";

/**
 * SaleBuyerStatement: immutable-once-approved statement of account for a DEAL's buyer — what they
 * owe (purchase price + additional charges) vs. what they've paid, for a period. Mirrors
 * SaleOwnerStatement's draft -> approve (-> reverse) pattern exactly, just deal-scoped instead of
 * owner/project-scoped, and with the debit/credit sense flipped (a buyer's debt increases on a
 * debit — an accrued obligation — and decreases on a credit — a payment).
 */

const STATEMENT_STATUSES = ["draft", "approved"];

const saleBuyerStatementSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    deal: { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal", required: true },
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: "SaleBuyer", required: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    statementNumber: { type: String, required: true, trim: true },
    version: { type: Number, required: true, default: 1, min: 1 },
    status: { type: String, enum: STATEMENT_STATUSES, required: true, default: "draft" },
    totalObligation: { type: Number, required: true, default: 0 },
    totalPaid: { type: Number, required: true, default: 0 },
    netBalance: { type: Number, required: true, default: 0 },
    currency: { type: String, required: true, default: "KES", trim: true, uppercase: true },
    entryCount: { type: Number, required: true, default: 0, min: 0 },
    generatedAt: { type: Date, required: true, default: Date.now },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reversedAt: { type: Date, default: null },
    reversedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    supersedesStatementId: { type: mongoose.Schema.Types.ObjectId, ref: "SaleBuyerStatement", default: null },
    supersededByStatementId: { type: mongoose.Schema.Types.ObjectId, ref: "SaleBuyerStatement", default: null },
    notes: { type: String, default: "", trim: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleBuyerStatementSchema.index(
  { business: 1, deal: 1, periodStart: 1, periodEnd: 1, version: 1 },
  { unique: true }
);
saleBuyerStatementSchema.index({ business: 1, statementNumber: 1 }, { unique: true });
saleBuyerStatementSchema.index({ business: 1, deal: 1, status: 1, periodStart: -1 });
saleBuyerStatementSchema.index({ business: 1, periodStart: -1 });

saleBuyerStatementSchema.post("init", function () {
  this._original = { status: this.status };
});

// Same immutability shape as SaleOwnerStatement — approved is frozen except the pure
// reverse-to-draft status flip (no GL entries are posted on approval, so nothing to unwind).
const REVERSAL_ALLOWED_PATHS = new Set(["status", "approvedAt", "approvedBy", "reversedAt", "reversedBy", "notes", "updatedAt"]);
saleBuyerStatementSchema.pre("save", function (next) {
  if (this.isNew || !this.isModified() || this._original?.status !== "approved") return next();
  const reversingToDraft = this.isModified("status") && this.status === "draft";
  const onlyAllowedFieldsChanged = this.modifiedPaths().every((p) => REVERSAL_ALLOWED_PATHS.has(p));
  if (!reversingToDraft || !onlyAllowedFieldsChanged) {
    return next(new Error("Approved buyer statements cannot be modified."));
  }
  next();
});

saleBuyerStatementSchema.pre("findOneAndUpdate", function (next) {
  const filter = this.getFilter();
  if (!filter.status) this.setQuery({ ...filter, status: { $ne: "approved" } });
  next();
});

saleBuyerStatementSchema.pre("updateOne", function (next) {
  const filter = this.getFilter();
  if (!filter.status) this.setQuery({ ...filter, status: { $ne: "approved" } });
  next();
});

saleBuyerStatementSchema.pre("findOneAndDelete", async function (next) {
  const existing = await this.model.findOne(this.getQuery()).select("status").lean();
  if (existing?.status === "approved") return next(new Error("Approved buyer statements cannot be deleted."));
  next();
});

export { STATEMENT_STATUSES };
export default mongoose.model("SaleBuyerStatement", saleBuyerStatementSchema);
