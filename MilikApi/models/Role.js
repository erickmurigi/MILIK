import mongoose from "mongoose";

// A named, admin-editable permission preset for one company. Applying a role to a user COPIES its
// permissions/moduleAccess into that user's company assignment at the moment it's applied — it is
// not a live link. Enforcement (Guard on the client, enforceRoutePermissions on the API) only ever
// reads the user's own assignment.permissions/moduleAccess, so a role is purely a convenience for
// filling that object out consistently; nothing downstream needs to know roles exist.
const roleSchema = new mongoose.Schema(
  {
    business:    { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    name:        { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: "" },
    // Same shape as User.companyAssignments[].moduleAccess / .permissions — Mixed, since the
    // resource/action catalogue (accessMatrix.js) can grow without a schema migration here.
    moduleAccess: { type: mongoose.Schema.Types.Mixed, default: {} },
    permissions:  { type: mongoose.Schema.Types.Mixed, default: {} },
    isActive:    { type: Boolean, default: true },
    createdBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    updatedBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

roleSchema.index({ business: 1, name: 1 }, { unique: true });
roleSchema.index({ business: 1, isActive: 1 });

export default mongoose.model("Role", roleSchema);
