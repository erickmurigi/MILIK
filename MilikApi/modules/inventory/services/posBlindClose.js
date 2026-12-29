// Blind close: a cashier counts the drawer without being told what the till expects, so the count
// can't be "made to fit". Staff with pos-sessions.expected (managers) still see it.
import InvPOSSettings from "../models/InvPOSSettings.js";
import { attachResolvedCompany } from "../../../controllers/verifyToken.js";
import { hasCompanyActionPermission, isSystemAdminUser } from "../../../utils/permissionControl.js";
import { round2 } from "../../../utils/math.js";
import { createError } from "../../../utils/error.js";

export async function canSeeExpectedCash(req, business) {
  if (isSystemAdminUser(req.user)) return true;
  const settings = await InvPOSSettings.findOne({ business }).select("blindClose").lean();
  if (settings && settings.blindClose === false) return true;
  const company = await attachResolvedCompany(req);
  return hasCompanyActionPermission({ user: req.user, company, moduleKey: "inventory", resource: "pos-sessions", action: "expected" });
}

// Kenyan notes and coins; anything else positive is accepted too (another currency's set).
export const DEFAULT_DENOMS = [1000, 500, 200, 100, 50, 40, 20, 10, 5, 1];

// [{denom, qty}] → clean rows + their total. Throws a plain message on bad input.
export function tallyCashCount(rows) {
  const clean = [];
  const seen = new Set();
  for (const r of rows || []) {
    const denom = round2(Number(r?.denom));
    const qty = Number(r?.qty || 0);
    if (!(denom > 0) || !Number.isFinite(qty) || qty < 0 || !Number.isInteger(qty)) {
      throw createError(400, "Each note or coin count must be a whole number");
    }
    if (seen.has(denom)) throw createError(400, `KES ${denom} is counted twice`);
    seen.add(denom);
    if (qty > 0) clean.push({ denom, qty });
  }
  return { rows: clean, total: round2(clean.reduce((s, r) => s + r.denom * r.qty, 0)) };
}
