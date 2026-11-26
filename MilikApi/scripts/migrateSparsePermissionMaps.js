// Before today's rights-audit fix, the permission save pipeline (sanitizePermissionMap in
// utils/accessMatrix.js) could never produce anything but a fully dense true/false map — every
// declared {resource, action} pair got an explicit `false` the moment any company assignment was
// saved, even ones nobody ever touched. hasCompanyActionPermission (utils/permissionControl.js)
// treats an explicit `false` as a deliberate denial that wins even under "Full access" — by design,
// so an admin can give someone Full access and still block one dangerous action. But since every
// stored permissions object has always been dense regardless of moduleAccess tier, that denial rule
// fired on literally everything nobody configured, so "Full access" (and "View only"'s view/export
// baseline) never actually granted anything beyond whatever a role preset or manual checkbox had
// explicitly set. A stored `false` is therefore indistinguishable from bug noise under every tier —
// there is no reliable way to tell which, if any, were ever a deliberate choice. This strips every
// `false`-valued key from every User.companyAssignments[].permissions object and every
// Role.permissions object, letting the module-tier fallback actually run going forward. Idempotent —
// safe to re-run; a record with no `false` keys is already a no-op.
//
// Dry run by default: node scripts/migrateSparsePermissionMaps.js
// Apply the change:   node scripts/migrateSparsePermissionMaps.js --apply
// One company only:   node scripts/migrateSparsePermissionMaps.js --apply --business=<companyId>
import "dotenv/config";
import mongoose from "mongoose";

const apply = process.argv.includes("--apply");
const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(`--${name}=`.length) : "";
};
const businessArg = getArg("business");

// Strips false-valued keys from a { resource: { action: boolean } } map. Keeps `true` keys and any
// non-boolean data untouched; drops a resource entirely if every one of its keys was false.
const stripFalseKeys = (permissions) => {
  if (!permissions || typeof permissions !== "object") return { changed: false, next: permissions };
  let changed = false;
  const next = {};
  for (const [resource, actions] of Object.entries(permissions)) {
    if (!actions || typeof actions !== "object") {
      next[resource] = actions;
      continue;
    }
    const kept = {};
    let hadAnyKey = false;
    for (const [action, value] of Object.entries(actions)) {
      hadAnyKey = true;
      if (value === false) {
        changed = true;
        continue;
      }
      kept[action] = value;
    }
    if (Object.keys(kept).length) next[resource] = kept;
    else if (hadAnyKey) changed = true; // resource had only false keys — drop it entirely
  }
  return { changed, next };
};

await mongoose.connect(process.env.MONGO_URL, { serverSelectionTimeoutMS: 30000 });

const users = mongoose.connection.db.collection("users");
const roles = mongoose.connection.db.collection("roles");

let usersTouched = 0;
let assignmentsTouched = 0;

const userFilter = businessArg
  ? { "companyAssignments.company": new mongoose.Types.ObjectId(businessArg) }
  : {};

const userCursor = users.find(userFilter, { projection: { companyAssignments: 1, email: 1 } });
for await (const user of userCursor) {
  const assignments = Array.isArray(user.companyAssignments) ? user.companyAssignments : [];
  let userChanged = false;
  let changedCount = 0;
  const nextAssignments = assignments.map((assignment) => {
    const { changed, next } = stripFalseKeys(assignment.permissions);
    if (!changed) return assignment;
    userChanged = true;
    changedCount += 1;
    return { ...assignment, permissions: next };
  });

  if (!userChanged) continue;
  usersTouched += 1;
  assignmentsTouched += changedCount;
  console.log(`${user.email || user._id}: cleaned ${changedCount} assignment(s)${apply ? "" : "   (dry run)"}`);
  if (apply) {
    await users.updateOne({ _id: user._id }, { $set: { companyAssignments: nextAssignments } });
  }
}

let rolesTouched = 0;
const roleFilter = businessArg ? { business: new mongoose.Types.ObjectId(businessArg) } : {};
const roleCursor = roles.find(roleFilter, { projection: { permissions: 1, name: 1 } });
for await (const role of roleCursor) {
  const { changed, next } = stripFalseKeys(role.permissions);
  if (!changed) continue;
  rolesTouched += 1;
  console.log(`Role "${role.name}" (${role._id}): cleaned${apply ? "" : "   (dry run)"}`);
  if (apply) {
    await roles.updateOne({ _id: role._id }, { $set: { permissions: next } });
  }
}

console.log(
  apply
    ? `Done: ${usersTouched} user(s) / ${assignmentsTouched} assignment(s) / ${rolesTouched} role(s) cleaned.`
    : `Dry run only. ${usersTouched} user(s) / ${assignmentsTouched} assignment(s) / ${rolesTouched} role(s) would change. Re-run with --apply.`
);

await mongoose.disconnect();
