import mongoose from "mongoose";
import { normalizePhoneForStorage } from "../../../utils/phone.js"; // 712345678 / +254… → 0712345678

const COMMISSION_TYPES = ["percentage", "flat"];
const AGENT_STATUSES = ["active", "inactive"];

const saleAgentSchema = new mongoose.Schema(
  {
    business: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    agentNumber: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, trim: true, set: normalizePhoneForStorage, default: "" },
    email: { type: String, trim: true, lowercase: true, default: "" },
    idNumber: { type: String, trim: true, default: "" },
    // KRA PIN (blank when the person has none, e.g. a foreign buyer). Printed on agreements / statements.
    kraPin: { type: String, trim: true, uppercase: true, default: "", validate: { validator: (v) => !v || /^[A-Z]\d{9}[A-Z]$/.test(v), message: "KRA PIN must be a letter, 9 digits and a letter (e.g. A012345678X)" } },
    // Where commission is paid (printed on the commission statement)
    payeeBank: {
      bankName: { type: String, trim: true, default: "" },
      branchName: { type: String, trim: true, default: "" },
      accountName: { type: String, trim: true, default: "" },
      accountNumber: { type: String, trim: true, default: "" },
      mobileNumber: { type: String, trim: true, set: normalizePhoneForStorage, default: "" },
    },
    commissionRate: { type: Number, min: 0, default: 3 },
    commissionType: { type: String, enum: COMMISSION_TYPES, default: "percentage" },
    status: { type: String, enum: AGENT_STATUSES, default: "active", index: true },
    // "broker" = outside agent (commission has withholding tax deducted); "employee" = staff paid commission
    // as part of salary, so no withholding tax — it is taxed through PAYE when paid via payroll.
    agentType: { type: String, enum: ["broker", "employee"], default: "broker" },
    // Withholding tax on this agent's commission (services/commissionWht.js): the company default, exempt
    // (certificate on file), or the agent's own rate. Ignored for employees (always 0).
    whtMode: { type: String, enum: ["default", "exempt", "custom"], default: "default" },
    whtRate: { type: Number, min: 0, max: 30, default: null },
    whtCertificate: { type: String, trim: true, default: "" },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    notes: { type: String, trim: true, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

saleAgentSchema.index({ business: 1, agentNumber: 1 }, { unique: true });
saleAgentSchema.index({ business: 1, status: 1 });
// One login ↔ one agent per company. Two agents on one login made the "own records" scope pick one of them
// arbitrarily (attachAgentScope uses findOne), hiding the other agent's customers from that login.
saleAgentSchema.index(
  { business: 1, userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $type: "objectId" } } }
);
saleAgentSchema.index({ business: 1, createdAt: -1 });
saleAgentSchema.index({ business: 1, fullName: "text", agentNumber: "text", phone: "text", email: "text" }, { default_language: "none" });

export default mongoose.model("SaleAgent", saleAgentSchema);
