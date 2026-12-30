// Staff till PINs: who has one, set / reset / remove, set your own, and the till's PIN check.
// See services/posPins.js for how cashier and manager-approval tokens work.
import mongoose from "mongoose";
import InvPosPin from "../models/InvPosPin.js";
import User from "../../../models/User.js";
import { createError } from "../../../utils/error.js";
import { resolveActiveBusinessId, currentUserId } from "../services/inventoryScope.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import InvStaffBranch from "../models/InvStaffBranch.js";
import InvLocation from "../models/InvLocation.js";
import { companyPinLength,
  APPROVAL_ACTIONS, CASHIER_RIGHT, APPROVAL_TTL_SECONDS, CASHIER_TTL_SECONDS,
  savePin, checkPin, loadStaff, subjectCan, issueCashierToken, issueApprovalToken,
  listStaffWithPins, assertMaySetPinFor,
} from "../services/posPins.js";

const audit = (req, business, action, target, message, severity = "important") =>
  logAuditEvent({
    req, company: business, action, category: "inventory", severity,
    targetType: "User", targetId: target.user._id, targetName: target.name, message,
  });

const targetStaff = async (business, userId) => {
  const staff = await loadStaff(business, userId);
  if (!staff) throw createError(404, "That person is not an active user in this company");
  return staff;
};

/** GET / — everyone in the company, whether they have a PIN, and what they can do at the till. Never any hash. */
export const listPins = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const [data, branchRows, pinLength] = await Promise.all([
      listStaffWithPins(req, business),
      InvStaffBranch.find({ business }).select("user locations").lean(),
      companyPinLength(business),
    ]);
    const branchesOf = new Map(branchRows.map((r) => [String(r.user), (r.locations || []).map(String)]));
    // branches: [] = every branch
    res.json({ success: true, data: data.map((d) => ({ ...d, branches: branchesOf.get(d.userId) || [] })), approvalActions: APPROVAL_ACTIONS, pinLength });
  } catch (err) { next(err); }
};

/** PUT /:userId/branches { locations: [] } — the branches this person may work the till at ([] = all). */
export const setUserBranches = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const target = await targetStaff(business, req.params.userId);
    const wanted = [...new Set((Array.isArray(req.body?.locations) ? req.body.locations : []).map(String))];
    if (wanted.some((id) => !mongoose.isValidObjectId(id))) throw createError(400, "Choose valid branches");
    const found = wanted.length ? await InvLocation.find({ _id: { $in: wanted }, business }).select("_id name").lean() : [];
    if (found.length !== wanted.length) throw createError(400, "One of those branches no longer exists");
    await InvStaffBranch.updateOne(
      { business, user: target.user._id },
      { $set: { locations: found.map((l) => l._id), setBy: currentUserId(req) || null } },
      { upsert: true }
    );
    audit(req, business, "inventory.pos.staff_branches", target,
      found.length ? `Till branches for ${target.name}: ${found.map((l) => l.name).join(", ")}` : `${target.name} may work at every branch`, "info");
    res.json({ success: true, data: { userId: String(target.user._id), branches: found.map((l) => String(l._id)) } });
  } catch (err) { next(err); }
};

/** GET /me — does the signed-in user have a PIN here? */
export const getMyPin = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const [pin, pinLength] = await Promise.all([
      userId ? InvPosPin.findOne({ business, user: userId }).select("lockedUntil updatedAt pinLength").lean() : null,
      companyPinLength(business),
    ]);
    res.json({ success: true, data: { hasPin: !!pin, pinSetAt: pin?.updatedAt || null, pinLockedUntil: pin?.lockedUntil || null, pinLength, pinNeedsReset: !!pin && pin.pinLength !== pinLength } });
  } catch (err) { next(err); }
};

/** PUT /me { pin, password } — set your own PIN; your account password confirms it is you. */
export const setMyPin = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    if (!userId) throw createError(400, "This sign-in can't have a till PIN");
    const user = await User.findById(userId).select("password");
    if (!user || !req.body?.password || !(await user.comparePassword(String(req.body.password)))) {
      throw createError(400, "Your password is not right");
    }
    const staff = await targetStaff(business, userId);
    await savePin({ business, userId, pin: req.body?.pin, setBy: userId });
    audit(req, business, "inventory.pos.pin_set", staff, `${staff.name} set their own till PIN`);
    res.json({ success: true, message: "Your PIN is saved" });
  } catch (err) { next(err); }
};

/** DELETE /me — remove your own PIN. */
export const removeMyPin = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const staff = await targetStaff(business, userId);
    await InvPosPin.deleteOne({ business, user: userId });
    audit(req, business, "inventory.pos.pin_removed", staff, `${staff.name} removed their own till PIN`);
    res.json({ success: true, message: "Your PIN is removed" });
  } catch (err) { next(err); }
};

/** PUT /:userId { pin } — a manager sets or resets someone's PIN (also clears a lockout). */
export const setUserPin = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(req.params.userId)) throw createError(404, "That person is not an active user in this company");
    const staff = await targetStaff(business, req.params.userId);
    await assertMaySetPinFor(req, staff);
    const had = await InvPosPin.exists({ business, user: staff.user._id });
    await savePin({ business, userId: staff.user._id, pin: req.body?.pin, setBy: currentUserId(req) });
    audit(req, business, had ? "inventory.pos.pin_reset" : "inventory.pos.pin_set", staff,
      `${had ? "Reset" : "Set"} the till PIN for ${staff.name}`);
    res.json({ success: true, message: `PIN saved for ${staff.name}` });
  } catch (err) { next(err); }
};

/** DELETE /:userId — a manager removes someone's PIN. */
export const removeUserPin = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(req.params.userId)) throw createError(404, "That person is not an active user in this company");
    const staff = await targetStaff(business, req.params.userId);
    await assertMaySetPinFor(req, staff);
    const { deletedCount } = await InvPosPin.deleteOne({ business, user: staff.user._id });
    if (deletedCount) audit(req, business, "inventory.pos.pin_removed", staff, `Removed the till PIN for ${staff.name}`);
    res.json({ success: true, message: deletedCount ? `PIN removed for ${staff.name}` : `${staff.name} has no PIN` });
  } catch (err) { next(err); }
};

/**
 * POST /verify { pin, purpose: "cashier" | "approve", action?, userId? }
 *  cashier → { token, userId, name, expiresIn } for the shift (needs pos-terminal.sell)
 *  approve → single-use { token, ... } for that one action (needs that action's right), 10 minutes
 */
export const verifyPin = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { pin, purpose, action, userId } = req.body || {};
    if (purpose !== "cashier" && purpose !== "approve") throw createError(400, "Say what the PIN is for");
    const spec = purpose === "approve" ? APPROVAL_ACTIONS[action] : CASHIER_RIGHT;
    if (!spec) throw createError(400, "Unknown approval");
    const staff = await checkPin(req, { business, pin, userId });
    if (!(await subjectCan(req, staff.subject, spec.resource, spec.action))) {
      throw Object.assign(createError(403, purpose === "approve" ? `${staff.name} can't approve ${spec.label.toLowerCase()}` : `${staff.name} can't sell at the till`), { data: { code: "PIN_NO_RIGHT" } });
    }
    const token = purpose === "approve" ? issueApprovalToken(req, business, staff, action) : issueCashierToken(req, business, staff);
    res.json({
      success: true,
      data: {
        token,
        userId: String(staff.user._id),
        name: staff.name,
        purpose,
        action: purpose === "approve" ? action : null,
        expiresIn: purpose === "approve" ? APPROVAL_TTL_SECONDS : CASHIER_TTL_SECONDS,
      },
    });
  } catch (err) { next(err); }
};
