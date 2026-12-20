import mongoose from "mongoose";

const auditLogSchema = new mongoose.Schema(
  {
    company: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    actorName: { type: String, default: "" },
    actorEmail: { type: String, default: "" },
    action: { type: String, required: true, index: true },
    category: {
      type: String,
      enum: ["auth", "users", "company", "settings", "finance", "property", "carwash", "hr", "inventory", "propertySale", "clients", "legal", "system"],
      default: "system",
      index: true,
    },
    severity: {
      type: String,
      enum: ["info", "important", "critical"],
      default: "important",
      index: true,
    },
    targetType: { type: String, default: "" },
    targetId: { type: String, default: "" },
    targetName: { type: String, default: "" },
    message: { type: String, required: true },
    // Structured before/after diff, where the event is a field-level edit (e.g. a settings or
    // config change) — [{ field: "rentAmount", from: 25000, to: 27000 }]. Left empty for events
    // that aren't a record edit (a payment, a reversal, a login) — the message already says it all.
    changes: { type: [{ field: String, from: mongoose.Schema.Types.Mixed, to: mongoose.Schema.Types.Mixed }], default: [] },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: "" },
    userAgent: { type: String, default: "" },
  },
  { timestamps: true }
);

auditLogSchema.index({ company: 1, createdAt: -1 });
auditLogSchema.index({ company: 1, category: 1, createdAt: -1 });
auditLogSchema.index({ company: 1, actor: 1, createdAt: -1 });
// One record's own history (a unit's price changes, a customer's agent moves)
auditLogSchema.index({ company: 1, targetType: 1, targetId: 1, createdAt: -1 });
// Every index above is company-prefixed, so a Milik-admin "all companies" query (routes/auditLogs.js
// with companyId="all" — used by the Audit tab's own "all companies" view and by System Admin
// Overview's recent-activity feed) has nothing to use and falls back to a full collection scan +
// in-memory sort. This is the one that backs that specific, unfiltered, recency-sorted read.
auditLogSchema.index({ createdAt: -1 });
// No TTL — audit history is kept for the life of the company record, matching the retention
// expectation for a financial system (KRA and most accounting regimes expect records retrievable
// for several years). A self-deleting audit trail defeats its own purpose.

export default mongoose.model("AuditLog", auditLogSchema);
