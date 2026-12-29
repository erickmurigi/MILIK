import mongoose from "mongoose";

// Which branches (inventory locations) a staff member may work the till at. No row, or an empty list,
// means every branch — so nobody loses access until a manager narrows it down.
const invStaffBranchSchema = new mongoose.Schema(
  {
    business:  { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    user:      { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    locations: [{ type: mongoose.Schema.Types.ObjectId, ref: "InvLocation" }],
    setBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

invStaffBranchSchema.index({ business: 1, user: 1 }, { unique: true });

export default mongoose.model("InvStaffBranch", invStaffBranchSchema);
