// Branch access at the till: a staff member works only at the branches ticked for them (InvStaffBranch).
// Nothing ticked = every branch. Admins / owners always have every branch. When a cashier is signed in
// at the till by PIN, it is that person's branches that count, not the account the device is logged in as.
import InvStaffBranch from "../models/InvStaffBranch.js";
import InvLocation from "../models/InvLocation.js";
import { createError } from "../../../utils/error.js";
import { isSystemAdminUser } from "../../../utils/permissionControl.js";
import { currentUserId } from "./inventoryScope.js";
import { readCashier } from "./posPins.js";

/** null = every branch, else a Set of location id strings. */
export async function allowedBranches(business, userId, subject = null) {
  if (!userId || isSystemAdminUser(subject) || subject?.adminAccess) return null;
  const row = await InvStaffBranch.findOne({ business, user: userId }).select("locations").lean();
  return row?.locations?.length ? new Set(row.locations.map(String)) : null;
}

/** Branches for whoever is acting on this request (PIN cashier first). */
export async function actingBranches(req, business) {
  const cashier = await readCashier(req);
  if (cashier) return allowedBranches(business, cashier.userId, cashier.subject);
  return allowedBranches(business, currentUserId(req), req.user);
}

/** Throws 403 when the acting person isn't set up to work at this branch. */
export async function assertBranch(req, business, locationId) {
  const allowed = await actingBranches(req, business);
  if (!allowed || allowed.has(String(locationId))) return;
  const loc = await InvLocation.findOne({ _id: locationId, business }).select("name").lean();
  throw createError(403, `You're not set up to work at ${loc?.name || "this branch"} — ask a manager to add it to your branches`);
}
