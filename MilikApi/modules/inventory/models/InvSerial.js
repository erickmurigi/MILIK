import mongoose from "mongoose";

// One physical unit of a serial-tracked product (phones, laptops, TVs): its serial / IMEI, where it
// is and what happened to it. Moved only by the stock engine (services/stockSerials.js), so the units
// "in stock" at a location always add up to that location's stock level.
export const SERIAL_STATUSES = ["in_stock", "sold", "in_transit", "returned", "removed"];

const invSerialSchema = new mongoose.Schema(
  {
    business:   { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    product:    { type: mongoose.Schema.Types.ObjectId, ref: "InvProduct", required: true },
    serial:     { type: String, required: true, trim: true, uppercase: true },
    serial2:    { type: String, trim: true, uppercase: true, default: "" }, // dual-SIM phones: IMEI 2 (serial is IMEI 1)
    status:     { type: String, enum: SERIAL_STATUSES, default: "in_stock" },
    location:   { type: mongoose.Schema.Types.ObjectId, ref: "InvLocation", default: null }, // where it is / last was
    receivedAt: { type: Date, default: null },     // first came into stock
    lastType:   { type: String, default: "" },     // stock entry type of the last move
    lastRef:    { type: String, default: "" },     // PO / receipt / transfer number of the last move
    posSale:    { type: mongoose.Schema.Types.ObjectId, ref: "POSSale", default: null }, // the sale it went out on
    soldAt:     { type: Date, default: null },
  },
  { timestamps: true }
);

invSerialSchema.index({ business: 1, product: 1, serial: 1 }, { unique: true });
invSerialSchema.index({ business: 1, serial: 1 });
// a dual-SIM phone is found by either IMEI (till scan, warranty search)
invSerialSchema.index({ business: 1, serial2: 1 }, { partialFilterExpression: { serial2: { $gt: "" } } });
invSerialSchema.index({ business: 1, product: 1, location: 1, status: 1 });
invSerialSchema.index({ business: 1, updatedAt: -1 }); // the list's sort + "last moved" date range

export default mongoose.model("InvSerial", invSerialSchema);
