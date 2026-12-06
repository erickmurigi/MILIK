// Two-factor state for Milik admins (System Administration access). Keyed by email because the
// main Milik admin is configured in the environment, not stored as a User.
import mongoose from "mongoose";

const trustedDeviceSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true },
    label: { type: String, default: "" },
    ip: { type: String, default: "" },
    lastUsedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

const adminSecuritySchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    totpSecret: { type: String, default: "" }, // encrypted; set once enrolment is confirmed
    pendingSecret: { type: String, default: "" }, // encrypted; shown as a QR code until confirmed
    pendingFor: { type: String, default: "" }, // the sign-in challenge that pendingSecret belongs to
    enabledAt: { type: Date, default: null },
    lastUsedStep: { type: Number, default: 0 }, // a code is accepted once (replay guard)
    recoveryCodes: [{ hash: String, usedAt: { type: Date, default: null } }],
    trustedDevices: [trustedDeviceSchema],
    challenge: { jti: { type: String, default: "" }, attempts: { type: Number, default: 0 } },
    stepUpUntil: { type: Date, default: null },
    stepUpSession: { type: String, default: "" }, // the login session that confirmed it
  },
  { timestamps: true }
);

export default mongoose.model("AdminSecurity", adminSecuritySchema);
