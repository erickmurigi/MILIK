import mongoose from "mongoose";

// A staff member's till PIN in one company (Square/Lightspeed style "team passcode").
// pinKey is an HMAC of the PIN keyed by a server secret + the company, so the till can find who typed a
// PIN without being told who they are, and two people in one company can never share a PIN.
// pinHash (bcrypt) is the real check. Neither is ever sent to the browser.
const invPosPinSchema = new mongoose.Schema(
  {
    business:       { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    user:           { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    pinHash:        { type: String, required: true, select: false },
    pinKey:         { type: String, required: true, select: false },
    pinLength:      { type: Number, default: null },   // digits — not secret; flags PINs that no longer fit the company length
    failedAttempts: { type: Number, default: 0 },
    lockedUntil:    { type: Date, default: null },
    setBy:          { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

invPosPinSchema.index({ business: 1, pinKey: 1 }, { unique: true });
invPosPinSchema.index({ business: 1, user: 1 }, { unique: true });

export default mongoose.model("InvPosPin", invPosPinSchema);
