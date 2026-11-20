import mongoose from "mongoose";

const scheduleItemSchema = new mongoose.Schema(
  {
    business:         { type: mongoose.Schema.Types.ObjectId, ref: "Company",    required: true },
    deal:             { type: mongoose.Schema.Types.ObjectId, ref: "SaleDeal",   required: true, index: true },
    installmentNumber:{ type: Number, required: true, min: 1 },
    dueDate:          { type: Date, required: true },
    expectedAmount:   { type: Number, required: true, min: 0 },
    description:      { type: String, trim: true, default: "" },
    // status is derived: overridden when linkedPayment is set or manually marked. Deliberately NOT
    // widened with a "part_paid" value — upcoming/overdue stay purely date-driven (so the overdue
    // reminder cron and every existing status-based query keep working unchanged even on a
    // partially-paid installment); "Part Paid" is a display-only label the frontend derives from
    // `0 < amountPaid < expectedAmount`, not a stored status of its own.
    status:           { type: String, enum: ["upcoming", "overdue", "paid", "waived"], default: "upcoming" },
    // How much of expectedAmount has actually been linked from confirmed payments so far (Phileo
    // acceptance test 6.3 — "track paid and outstanding per instalment"). status only flips to "paid"
    // once this reaches expectedAmount; a partial amount here leaves status exactly as it already was
    // (upcoming/overdue, following the due date) with this field as the only record of partial progress.
    amountPaid:       { type: Number, default: 0, min: 0 },
    // Every payment that has contributed to this installment, and how much of it — linkedPayment
    // (below) is kept in lockstep as "the latest one" purely for backward compat with existing reads;
    // this array is the actual source of truth once more than one payment is involved.
    linkedPayments:   [{
      _id: false,
      payment:  { type: mongoose.Schema.Types.ObjectId, ref: "SalePayment", required: true },
      amount:   { type: Number, required: true, min: 0.01 },
      linkedAt: { type: Date, default: Date.now },
    }],
    linkedPayment:    { type: mongoose.Schema.Types.ObjectId, ref: "SalePayment", default: null },
    createdBy:        { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy:        { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

scheduleItemSchema.index({ business: 1, deal: 1, installmentNumber: 1 }, { unique: true });
scheduleItemSchema.index({ business: 1, dueDate: 1, status: 1 });
scheduleItemSchema.index({ business: 1, status: 1, dueDate: 1 });

export default mongoose.model("SalePaymentSchedule", scheduleItemSchema);
