import mongoose from "mongoose";

// Settings for one credit customer of the till. A customer is still known by the key their sales
// share (services/posCredit.js customerKeyOf: phone, else name); this record only holds what can't
// be read from the sales, for now the credit limit. No limit = no cap.
const invCreditCustomerSchema = new mongoose.Schema(
  {
    business:      { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    key:           { type: String, required: true, trim: true },
    customerName:  { type: String, trim: true, default: "" },
    customerPhone: { type: String, trim: true, default: "" },
    creditLimit:   { type: Number, default: null, min: 0 },
    updatedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

invCreditCustomerSchema.index({ business: 1, key: 1 }, { unique: true });

export default mongoose.model("InvCreditCustomer", invCreditCustomerSchema);
