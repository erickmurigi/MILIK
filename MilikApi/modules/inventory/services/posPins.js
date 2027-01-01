// Till PINs and manager approvals (Square/Lightspeed/Toast style).
//
//  - Each person who works a till has a 4–6 digit PIN in this company (models/InvPosPin.js).
//  - Cashier PIN: on a shared till login, the cashier types their PIN and gets a "cashier token" for the
//    shift. Sales/returns/voids made with it are recorded under that person, with the signed-in account
//    kept as deviceUser, and are judged by THAT person's rights.
//  - Manager approval: when the person at the till lacks a right (price change, void, refund, cash out),
//    a manager types their PIN and gets a single-use approval token for that one action, 10 minutes.
//
// Tokens are signed with a key derived from JWT_SECRET (never valid as a login token), carry the company,
// the action and the signed-in account they were issued to, and are rechecked against the person's current
// rights whenever they are used.
import crypto from "crypto";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import InvPosPin from "../models/InvPosPin.js";
import InvPOSSettings from "../models/InvPOSSettings.js";
import POSApprovalUse from "../models/POSApprovalUse.js";
import User from "../../../models/User.js";
import { createError } from "../../../utils/error.js";
import { attachResolvedCompany } from "../../../controllers/verifyToken.js";
import { hasCompanyActionPermission, isSystemAdminUser, getAccessibleCompanyIds } from "../../../utils/permissionControl.js";
import { resolveActiveBusinessId, currentUserId } from "./inventoryScope.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";

export const MAX_FAILED_TRIES = 5;
export const LOCK_MINUTES = 15;
export const APPROVAL_TTL_SECONDS = 10 * 60;
export const CASHIER_TTL_SECONDS = 12 * 60 * 60;

/** What a manager PIN can approve, and the right the approver must hold. */
export const APPROVAL_ACTIONS = Object.freeze({
  override: { resource: "pos-terminal", action: "override", label: "Price change" },
  void:     { resource: "pos-terminal", action: "void",     label: "Void sale" },
  refund:   { resource: "pos-terminal", action: "refund",   label: "Refund" },
  cashout:  { resource: "pos-sessions", action: "cashout",  label: "Cash out" },
  credit:      { resource: "pos-terminal", action: "credit", label: "Credit sale" },
  creditLimit: { resource: "pos-credit",   action: "limit",  label: "Going over the credit limit" },
  cashDiff:    { resource: "pos-sessions", action: "variance", label: "Closing with a cash difference" },
});
export const CASHIER_RIGHT = Object.freeze({ resource: "pos-terminal", action: "sell" });

const AUDIENCE = "milik-pos";
const ISSUER = "milik-api";
// bcrypt of a random string: compared against when no PIN matched, so a miss takes as long as a hit.
let dummyHash = null;
const getDummyHash = async () => (dummyHash ||= await bcrypt.hash(crypto.randomBytes(12).toString("hex"), 10));

const baseSecret = () => {
  const s = process.env.POS_PIN_SECRET || process.env.JWT_SECRET;
  if (!s) throw new Error("JWT_SECRET environment variable is required");
  return s;
};
// separate keys for the PIN lookup and for POS tokens, so neither can stand in for a login token
const tokenSecret = () => crypto.createHmac("sha256", baseSecret()).update("milik-pos-token").digest("hex");

/** Looks a PIN up without knowing whose it is. Company-specific, so the same PIN in two companies differs. */
export const pinKeyOf = (business, pin) =>
  crypto.createHmac("sha256", baseSecret()).update(`pos-pin|${String(business)}|${String(pin)}`).digest("hex");

const EASY = new Set(["2580", "0852", "1122", "1100", "2000", "1010", "6969", "1004", "112233", "121212", "123321", "147258", "159753"]);
const isSequence = (pin) => {
  const d = [...pin].map(Number);
  const up = d.every((v, i) => i === 0 || v === (d[i - 1] + 1) % 10);
  const down = d.every((v, i) => i === 0 || v === (d[i - 1] + 9) % 10);
  return up || down;
};
const isRepeat = (pin) => {
  for (let k = 1; k <= pin.length / 2; k += 1) {
    if (pin.length % k === 0 && pin.slice(0, k).repeat(pin.length / k) === pin) return true;
  }
  return false;
};

/** Throws a plain 400 unless the PIN is 4–6 digits (exactly `length` when given) and not easy to guess. */
export const assertGoodPin = (raw, length = null) => {
  const pin = String(raw ?? "");
  if (!/^\d{4,6}$/.test(pin)) throw createError(400, "A PIN is 4 to 6 digits");
  if (length && pin.length !== Number(length)) throw createError(400, `Till PINs in this company are ${length} digits`);
  if (isRepeat(pin) || isSequence(pin) || EASY.has(pin)) throw createError(400, "That PIN is too easy to guess, choose another");
  return pin;
};

const USER_FIELDS =
  "surname otherNames email company primaryCompany accessibleCompanies companyAssignments adminAccess superAdminAccess setupAccess companySetupAccess moduleAccess permissions isActive locked isSystemAuditUser";

export const personName = (u) => [u?.surname, u?.otherNames].filter(Boolean).join(" ").trim() || u?.email || "Staff";

/** The same shape verifyToken puts on req.user, built from the database, for judging someone else's rights. */
export const permissionSubject = (u) => ({
  _id: String(u._id),
  id: String(u._id),
  email: u.email,
  surname: u.surname,
  otherNames: u.otherNames,
  company: u.company ? String(u.company) : null,
  primaryCompany: u.primaryCompany ? String(u.primaryCompany) : null,
  accessibleCompanies: (u.accessibleCompanies || []).map(String),
  companyAssignments: (u.companyAssignments || []).map((a) => ({
    company: String(a.company),
    moduleAccess: a.moduleAccess || {},
    permissions: a.permissions || {},
    rights: a.rights || [],
  })),
  adminAccess: !!u.adminAccess,
  superAdminAccess: !!u.superAdminAccess,
  setupAccess: !!u.setupAccess,
  companySetupAccess: !!u.companySetupAccess,
  moduleAccess: u.moduleAccess || {},
  permissions: u.permissions || {},
  isSystemAdmin: false,
});

const companyUserFilter = (business) => {
  const id = new mongoose.Types.ObjectId(String(business));
  return { $or: [{ company: id }, { primaryCompany: id }, { accessibleCompanies: id }, { "companyAssignments.company": id }] };
};

/** An active, unlocked user who belongs to this company, or null. */
export const loadStaff = async (business, userId) => {
  if (!mongoose.isValidObjectId(String(userId || ""))) return null;
  const u = await User.findOne({ _id: userId, isActive: { $ne: false }, locked: { $ne: true } }).select(USER_FIELDS).lean();
  if (!u) return null;
  const subject = permissionSubject(u);
  if (!getAccessibleCompanyIds(subject).includes(String(business))) return null;
  return { user: u, subject, name: personName(u) };
};

/** Does this person (a req.user or a permissionSubject) hold resource.action in the request's company? */
export const subjectCan = async (req, subject, resource, action) => {
  if (isSystemAdminUser(subject)) return true;
  const company = await attachResolvedCompany(req);
  return hasCompanyActionPermission({ user: subject, company, moduleKey: "inventory", resource, action });
};

const deviceKey = (req) => currentUserId(req) || (isSystemAdminUser(req.user) ? "admin" : "");

const posError = (status, message, data) => {
  const err = createError(status, message);
  if (data) err.data = data;
  return err;
};

// ── PIN records ─────────────────────────────────────────────────────────────────

/** Sets or replaces a user's PIN. Clears any lockout. */
/** The company's till PIN length (POS settings), 4 by default. */
export const companyPinLength = async (business) =>
  Number((await InvPOSSettings.findOne({ business }).select("pinLength").lean())?.pinLength) || 4;

export const savePin = async ({ business, userId, pin, setBy }) => {
  const clean = assertGoodPin(pin, await companyPinLength(business));
  const pinHash = await bcrypt.hash(clean, 10);
  try {
    await InvPosPin.findOneAndUpdate(
      { business, user: userId },
      { $set: { pinHash, pinKey: pinKeyOf(business, clean), pinLength: clean.length, failedAttempts: 0, lockedUntil: null, setBy: setBy || null } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    if (err?.code === 11000 && (err?.keyPattern?.pinKey || /pinKey/.test(String(err?.message)))) {
      throw createError(409, "That PIN is taken, choose another");
    }
    throw err;
  }
};

const lockMessage = (until) => {
  const mins = Math.max(1, Math.ceil((new Date(until).getTime() - Date.now()) / 60000));
  return `Too many wrong tries. This PIN is locked for ${mins} more minute${mins === 1 ? "" : "s"}`;
};

const countWrongTry = async (req, business, rec) => {
  const after = await InvPosPin.findOneAndUpdate({ _id: rec._id }, { $inc: { failedAttempts: 1 } }, { new: true }).lean();
  if (!after || after.failedAttempts < MAX_FAILED_TRIES) return;
  const lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60000);
  await InvPosPin.updateOne({ _id: rec._id }, { $set: { lockedUntil, failedAttempts: 0 } });
  const who = await User.findById(rec.user).select("surname otherNames email").lean();
  logAuditEvent({
    req, company: business,
    action: "inventory.pos.pin_locked",
    category: "inventory",
    severity: "important",
    targetType: "User",
    targetId: rec.user,
    targetName: personName(who),
    message: `Till PIN for ${personName(who)} locked for ${LOCK_MINUTES} minutes after ${MAX_FAILED_TRIES} wrong tries`,
  });
};

/**
 * Checks a PIN typed at the till and returns the person, or throws.
 * Without userId the PIN itself says who it is; with userId (person chosen from a list) a wrong PIN counts
 * against that person and locks their PIN after MAX_FAILED_TRIES. Never 401: the web client signs out on 401.
 */
export const checkPin = async (req, { business, pin, userId = null }) => {
  const raw = String(pin ?? "");
  const wellFormed = /^\d{4,6}$/.test(raw);
  let rec = null;
  if (userId && mongoose.isValidObjectId(String(userId))) {
    rec = await InvPosPin.findOne({ business, user: userId }).select("+pinHash").lean();
  } else if (wellFormed) {
    rec = await InvPosPin.findOne({ business, pinKey: pinKeyOf(business, raw) }).select("+pinHash").lean();
  }
  if (rec?.lockedUntil && new Date(rec.lockedUntil) > new Date()) throw posError(429, lockMessage(rec.lockedUntil), { code: "PIN_LOCKED" });
  const ok = wellFormed && rec ? await bcrypt.compare(raw, rec.pinHash) : (await bcrypt.compare(raw || "0", await getDummyHash()), false);
  if (!ok) {
    if (rec) await countWrongTry(req, business, rec);
    throw posError(400, "Wrong PIN, try again", { code: "PIN_WRONG" });
  }
  if (rec.failedAttempts || rec.lockedUntil) await InvPosPin.updateOne({ _id: rec._id }, { $set: { failedAttempts: 0, lockedUntil: null } });
  const staff = await loadStaff(business, rec.user);
  if (!staff) throw posError(403, "This person can no longer use the till in this company", { code: "PIN_USER_INACTIVE" });
  return staff;
};

// ── tokens ──────────────────────────────────────────────────────────────────────

export const issueCashierToken = (req, business, staff) =>
  jwt.sign(
    { typ: "pos-cashier", b: String(business), by: deviceKey(req), name: staff.name },
    tokenSecret(),
    { subject: String(staff.user._id), audience: AUDIENCE, issuer: ISSUER, expiresIn: CASHIER_TTL_SECONDS, jwtid: crypto.randomUUID() }
  );

export const issueApprovalToken = (req, business, staff, action) =>
  jwt.sign(
    { typ: "pos-approve", b: String(business), a: action, by: deviceKey(req), name: staff.name },
    tokenSecret(),
    { subject: String(staff.user._id), audience: AUDIENCE, issuer: ISSUER, expiresIn: APPROVAL_TTL_SECONDS, jwtid: crypto.randomUUID() }
  );

const readClaims = (token, typ) => {
  try {
    const c = jwt.verify(String(token), tokenSecret(), { audience: AUDIENCE, issuer: ISSUER, algorithms: ["HS256"] });
    return c?.typ === typ ? c : null;
  } catch {
    return null;
  }
};

// One sale can need several approvals (a price change and a credit sale): the till then sends them all
// as approvalTokens { action: token }. A single approvalToken (older tills) still works for one.
const approvalTokenOf = (req, action) => {
  const many = req.body?.approvalTokens;
  if (many && typeof many === "object") return typeof many[action] === "string" ? many[action] : null;
  return req.body?.approvalToken || req.headers?.["x-pos-approval"] || null;
};
/** Did the till send an approval for `action` (not yet checked)? Lets a controller ask for every missing
 *  approval before spending any of them. */
export const hasApprovalToken = (req, action) => Boolean(approvalTokenOf(req, action));
const cashierTokenOf = (req) => req.body?.cashierToken || req.headers?.["x-pos-cashier"] || null;

/**
 * The PIN cashier for this request, or null when none was sent. Memoised on req.posCashier.
 * Throws (400, code CASHIER_PIN_EXPIRED) when a token was sent but is no longer good — the till should lock.
 * Returns { userId, name, subject }.
 */
export const readCashier = async (req) => {
  if (req.posCashier !== undefined) return req.posCashier;
  const token = cashierTokenOf(req);
  if (!token) { req.posCashier = null; return null; }
  const business = String(resolveActiveBusinessId(req));
  const c = readClaims(token, "pos-cashier");
  const expired = () => posError(400, "Your till PIN session has ended. Enter your PIN again", { code: "CASHIER_PIN_EXPIRED" });
  if (!c || c.b !== business || c.by !== deviceKey(req)) throw expired();
  const staff = await loadStaff(business, c.sub);
  if (!staff || !(await subjectCan(req, staff.subject, CASHIER_RIGHT.resource, CASHIER_RIGHT.action))) throw expired();
  req.posCashier = { userId: String(staff.user._id), name: staff.name, subject: staff.subject };
  return req.posCashier;
};

/** Whose rights count for this request: the PIN cashier when one is signed in, else the signed-in user. */
export const actingSubject = async (req) => (await readCashier(req))?.subject || req.user;

/**
 * Spends the manager approval sent with this request (body.approvalToken or header X-POS-Approval) for
 * `action` (a key of APPROVAL_ACTIONS). Returns { userId, name } of the approver, or null when no token was
 * sent. Throws when a token was sent but is wrong, expired, for another action/company/till login, already
 * used, or the approver no longer holds the right. Works once: a second call with the same token fails.
 * Memoised per request so a route check and its controller can both ask.
 */
export const consumeApproval = async (req, action, { target = "" } = {}) => {
  req.posApprovals ||= {};
  if (req.posApprovals[action] !== undefined) return req.posApprovals[action];
  const token = approvalTokenOf(req, action);
  if (!token) return null;
  const spec = APPROVAL_ACTIONS[action];
  if (!spec) throw createError(400, "Unknown approval");
  const business = String(resolveActiveBusinessId(req));
  const c = readClaims(token, "pos-approve");
  const refused = (msg = "This manager approval is not valid any more. Ask the manager again") =>
    posError(403, msg, { code: "APPROVAL_REQUIRED", approvalAction: action });
  if (!c || c.b !== business || c.by !== deviceKey(req)) throw refused();
  if (c.a !== action) throw refused(`This approval was for ${APPROVAL_ACTIONS[c.a]?.label || "something else"}, not ${spec.label}`);
  const staff = await loadStaff(business, c.sub);
  if (!staff || !(await subjectCan(req, staff.subject, spec.resource, spec.action))) throw refused();
  try {
    await POSApprovalUse.create({
      business, jti: c.jti, action, approvedBy: staff.user._id, usedBy: currentUserId(req),
      expiresAt: new Date((c.exp || Math.floor(Date.now() / 1000) + APPROVAL_TTL_SECONDS) * 1000),
    });
  } catch (err) {
    if (err?.code === 11000) throw refused("This approval was already used. Ask the manager again");
    throw err;
  }
  const approval = { userId: String(staff.user._id), name: staff.name };
  req.posApprovals[action] = approval;
  const cashier = req.posCashier || null;
  logAuditEvent({
    req, company: business,
    actor: { id: staff.user._id, surname: staff.user.surname, otherNames: staff.user.otherNames, email: staff.user.email },
    action: "inventory.pos.manager_approval",
    category: "inventory",
    severity: "important",
    targetType: "POSApproval",
    targetName: target || spec.label,
    message: `${staff.name} approved ${spec.label.toLowerCase()}${target ? ` (${target})` : ""} at the till${cashier ? ` for ${cashier.name}` : ""}`,
    metadata: { approvalAction: action, approvedBy: approval.userId, cashier: cashier?.userId || null, deviceUser: currentUserId(req) },
  });
  return approval;
};

/**
 * Route guard: lets the request through when the acting person (PIN cashier, else signed-in user) holds
 * resource.action, or — when approvalAction is given — a valid manager approval for it comes with the
 * request (it is spent here and left on req.posApprovals[approvalAction] for the controller).
 * Refusals are 403 with { code: "APPROVAL_REQUIRED", approvalAction } so the till can ask for a manager PIN.
 */
export const requirePosRight = (resource, action, approvalAction = null) => async (req, _res, next) => {
  try {
    const subject = await actingSubject(req);
    if (await subjectCan(req, subject, resource, action)) return next();
    if (approvalAction && (await consumeApproval(req, approvalAction))) return next();
    const label = approvalAction ? APPROVAL_ACTIONS[approvalAction].label : `${resource}.${action}`;
    return next(posError(403, approvalAction ? `${label} needs a manager` : `Permission denied for ${resource}.${action}`,
      approvalAction ? { code: "APPROVAL_REQUIRED", approvalAction } : undefined));
  } catch (err) {
    next(err);
  }
};

// ── staff list (for the PIN screen) ─────────────────────────────────────────────

export const listStaffWithPins = async (req, business) => {
  const [users, pins] = await Promise.all([
    User.find({ ...companyUserFilter(business), isActive: { $ne: false }, isSystemAuditUser: { $ne: true } })
      .select(USER_FIELDS).sort({ surname: 1, otherNames: 1 }).limit(2000).lean(),
    InvPosPin.find({ business }).select("user lockedUntil updatedAt setBy pinLength").lean(),
  ]);
  const length = await companyPinLength(business);
  const pinByUser = new Map(pins.map((p) => [String(p.user), p]));
  const company = await attachResolvedCompany(req);
  const can = (subject, r, a) => hasCompanyActionPermission({ user: subject, company, moduleKey: "inventory", resource: r, action: a });
  const now = new Date();
  return users.map((u) => {
    const subject = permissionSubject(u);
    const pin = pinByUser.get(String(u._id));
    return {
      userId: String(u._id),
      name: personName(u),
      email: u.email || "",
      locked: !!u.locked,
      hasPin: !!pin,
      pinLockedUntil: pin?.lockedUntil && new Date(pin.lockedUntil) > now ? pin.lockedUntil : null,
      pinSetAt: pin?.updatedAt || null,
      // set before the company length changed (or before lengths were recorded): the pad can't take it
      pinNeedsReset: !!pin && pin.pinLength !== length,
      canSell: can(subject, CASHIER_RIGHT.resource, CASHIER_RIGHT.action),
      approves: Object.entries(APPROVAL_ACTIONS).filter(([, s]) => can(subject, s.resource, s.action)).map(([k]) => k),
    };
  });
};

/**
 * Someone setting another person's PIN must hold every till right that person holds — otherwise a
 * PIN manager could set the owner's PIN and then approve voids as the owner.
 */
export const assertMaySetPinFor = async (req, target) => {
  if (isSystemAdminUser(req.user)) return;
  if (String(target.user._id) === currentUserId(req)) return;
  const company = await attachResolvedCompany(req);
  const can = (subject, r, a) => hasCompanyActionPermission({ user: subject, company, moduleKey: "inventory", resource: r, action: a });
  const rights = [...Object.values(APPROVAL_ACTIONS), { resource: "pos-pins", action: "manage" }];
  const more = (target.subject.adminAccess && !req.user?.adminAccess) || rights.some((s) => can(target.subject, s.resource, s.action) && !can(req.user, s.resource, s.action));
  if (more) throw createError(403, "You can't set a PIN for someone with more till rights than you");
};
