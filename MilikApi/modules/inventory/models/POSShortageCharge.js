import mongoose from "mongoose";

// A till shortage a manager decided the cashier must make good (services/tillShortages.js). The close
// booked the shortage as a company loss (Dr 5020); charging it moves it to Staff Till Shortages (1285,
// Dr 1285 / Cr 5020). It is then got back in cash or from salary (POSShortageRecovery), oldest first.
// Cancelling (only while nothing has been got back) reverses it: a company loss again.
export const SHORTAGE_RECOVER_BY = ["cash", "payroll"];

const posShortageChargeSchema = new mongoose.Schema(
  {
    business:      { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    chargeNumber:  { type: String, required: true, trim: true },
    session:       { type: mongoose.Schema.Types.ObjectId, ref: "POSSession", required: true },
    sessionNumber: { type: String, trim: true, default: "" },
    amount:        { type: Number, required: true, min: 0.01 },
    // who makes it good: the till login, and the HR employee when it comes off their salary
    staffUser:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    staffName:     { type: String, required: true, trim: true },
    employee:      { type: mongoose.Schema.Types.ObjectId, ref: "HREmployee", default: null },
    recoverBy:     { type: String, enum: SHORTAGE_RECOVER_BY, default: "cash" },
    // payroll: most taken in one pay run (blank = all of it in the next run)
    installment:   { type: Number, default: null, min: 0 },
    recovered:     { type: Number, default: 0, min: 0 },
    status:        { type: String, enum: ["open", "recovered", "cancelled"], default: "open" },
    // the staff member's agreement / the finding, kept with the charge
    note:          { type: String, trim: true, default: "" },
    chargedAt:     { type: Date, default: Date.now },
    chargedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    cancelledAt:   { type: Date, default: null },
    cancelledBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    cancelReason:  { type: String, trim: true, default: "" },
  },
  { timestamps: true }
);

posShortageChargeSchema.index({ business: 1, chargeNumber: 1 }, { unique: true });
// one live charge per shift
posShortageChargeSchema.index({ business: 1, session: 1 }, { unique: true, partialFilterExpression: { status: { $in: ["open", "recovered"] } } });
posShortageChargeSchema.index({ business: 1, status: 1, chargedAt: -1 });
posShortageChargeSchema.index({ business: 1, employee: 1, status: 1 });

export default mongoose.model("POSShortageCharge", posShortageChargeSchema);
