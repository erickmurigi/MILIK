import mongoose from "mongoose";

// Money got back on a till shortage charged to staff (POSShortageCharge): paid back in cash (Dr the cash
// / bank / M-Pesa account) or taken from salary when a payroll run is approved (Dr 2174 Other Payroll
// Deductions Payable); both Cr 1285 Staff Till Shortages. A cash one can be voided; a payroll one is
// voided only by reversing that payroll run.
const posShortageRecoverySchema = new mongoose.Schema(
  {
    business:       { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    recoveryNumber: { type: String, required: true, trim: true },
    charge:         { type: mongoose.Schema.Types.ObjectId, ref: "POSShortageCharge", required: true },
    chargeNumber:   { type: String, trim: true, default: "" },
    staffName:      { type: String, trim: true, default: "" },
    kind:           { type: String, enum: ["cash", "payroll"], required: true },
    amount:         { type: Number, required: true, min: 0.01 },
    date:           { type: Date, required: true },
    accountId:      { type: mongoose.Schema.Types.ObjectId, ref: "ChartOfAccount", required: true },
    accountName:    { type: String, trim: true, default: "" },
    reference:      { type: String, trim: true, default: "" },
    payrollPeriod:  { type: mongoose.Schema.Types.ObjectId, ref: "HRPayrollPeriod", default: null },
    payslip:        { type: mongoose.Schema.Types.ObjectId, ref: "HRPayslip", default: null },
    periodLabel:    { type: String, trim: true, default: "" },
    status:         { type: String, enum: ["confirmed", "voided"], default: "confirmed" },
    voidedAt:       { type: Date, default: null },
    voidedBy:       { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    voidReason:     { type: String, trim: true, default: "" },
    createdBy:      { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

posShortageRecoverySchema.index({ business: 1, recoveryNumber: 1 }, { unique: true });
posShortageRecoverySchema.index({ business: 1, charge: 1, date: 1 });
// a payroll run takes from one charge once
posShortageRecoverySchema.index({ charge: 1, payrollPeriod: 1 }, { unique: true, partialFilterExpression: { kind: "payroll", status: "confirmed" } });

export default mongoose.model("POSShortageRecovery", posShortageRecoverySchema);
