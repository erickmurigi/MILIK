import mongoose from "mongoose";

// One row per manager-PIN approval that has been spent, so an approval token works exactly once.
// Rows delete themselves (TTL) once the token would have expired anyway.
const posApprovalUseSchema = new mongoose.Schema(
  {
    business:   { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    jti:        { type: String, required: true },
    action:     { type: String, required: true },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    usedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    expiresAt:  { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

posApprovalUseSchema.index({ jti: 1 }, { unique: true });
posApprovalUseSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("POSApprovalUse", posApprovalUseSchema);
