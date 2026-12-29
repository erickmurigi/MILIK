import mongoose from "mongoose";

// KRA eTIMS outcome stamped on a till sale (etims; etimsVoid for the credit note of a void) or a return.
// Absent = eTIMS was off when it happened. The full request/response log lives in EtimsSubmission
// (modules/clients/models/EtimsSubmission.js); this is the copy the receipt and Sales History read.
//   pending   = queued or being retried automatically
//   sent      = KRA signed it (invoiceNumber, receiptSignature, qrUrl filled)
//   failed    = KRA kept refusing and automatic retries stopped — use "Resend to KRA"
//   cancelled = never sent (the sale was voided before KRA received it)
export const posEtimsStatusSchema = new mongoose.Schema(
  {
    status:           { type: String, enum: ["pending", "sent", "failed", "cancelled"], default: "pending" },
    invoiceNumber:    { type: String, trim: true, default: "" },  // KRA CU invoice number (sdcId/rcptNo)
    etimsInvoiceNo:   { type: Number, default: null },            // our sequence number sent as invcNo
    receiptSignature: { type: String, trim: true, default: "" },
    internalData:     { type: String, trim: true, default: "" },
    qrUrl:            { type: String, trim: true, default: "" },
    sentAt:           { type: Date, default: null },
    error:            { type: String, trim: true, default: "" },
    attempts:         { type: Number, default: 0 },
  },
  { _id: false }
);
