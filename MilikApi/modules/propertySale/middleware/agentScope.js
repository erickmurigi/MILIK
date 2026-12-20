import mongoose from "mongoose";
import SaleAgent from "../models/SaleAgent.js";
import SaleSettings from "../models/SaleSettings.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleLead from "../models/SaleLead.js";
import SaleOffer from "../models/SaleOffer.js";
import { currentUserId, resolveBusinessId } from "../../../utils/requestContext.js";
import { getScopedPermissions } from "../../../utils/permissionControl.js";

// The permission that lifts the "own records only" rule for a login that is ALSO a sales agent — a sales
// manager or director who sells themselves still needs to see and manage the whole team. It only ever
// matters for agent-linked logins: a login with no agent profile (admin, finance, management) is never
// scoped by agent, because the permission map stores every ungranted action as an explicit false, so
// "restrict whoever lacks viewAll" would lock out every accountant the next time their user was saved.
//
// It must be an EXPLICIT grant (or admin access). hasCompanyActionPermission is deliberately NOT used: it
// treats a module-level "Full access" as granting every unset action, and sales agents routinely have
// Property Sales at "Full access" — that fallback would silently lift the scope off every one of them.
export const VIEW_ALL_RESOURCE = "sale-records";
export const VIEW_ALL_ACTION = "viewAll";
const canViewAllSaleRecords = (req, businessId) => {
  const user = req.user || {};
  if (user.adminAccess) return true;
  const perms = getScopedPermissions(user, String(businessId)) || {};
  return perms?.[VIEW_ALL_RESOURCE]?.[VIEW_ALL_ACTION] === true
    || perms?.[`${VIEW_ALL_RESOURCE}.${VIEW_ALL_ACTION}`] === true;
};

// Same explicit-grant rule for the rights a manager can hand an own-records-only agent one by one (e.g. adding
// units to a project). Module "Full access" must never count, for the reason given above.
export const hasExplicitSaleGrant = (req, businessId, resource, action) => {
  const user = req.user || {};
  if (user.adminAccess) return true;
  const perms = getScopedPermissions(user, String(businessId)) || {};
  return perms?.[resource]?.[action] === true || perms?.[`${resource}.${action}`] === true;
};

// Project-unit rights an own-records-only agent can be given (managers and admins never need them)
export const PROJECT_UNITS_RESOURCE = "sale-project-units";

// Company-wide switch (Sale Settings -> agentVisibility): "own" (default) keeps agent-linked users to their own
// records, "all" lets them see the whole business. Cached briefly per business; the settings endpoint clears it.
const VISIBILITY_TTL_MS = 30_000;
const visibilityCache = new Map();
export const invalidateAgentVisibilityCache = (business) => visibilityCache.delete(String(business));

const getAgentVisibility = async (business) => {
  const key = String(business);
  const hit = visibilityCache.get(key);
  if (hit && Date.now() - hit.at < VISIBILITY_TTL_MS) return hit.mode;
  const settings = await SaleSettings.findOne({ business }).select("agentVisibility").lean();
  const mode = settings?.agentVisibility === "all" ? "all" : "own";
  visibilityCache.set(key, { mode, at: Date.now() });
  return mode;
};

/**
 * Sets, for a logged-in user who is linked to a SaleAgent (SaleAgent.userId):
 *   req.saleAgentSelf - that agent's id, always (used for rules that hold in every mode, e.g. no self-approval)
 *   req.saleAgentId   - that agent's id ONLY when the company keeps agents to their own records; null otherwise.
 *                       Downstream controllers scope queries on this.
 *
 * - Business id is resolved exactly like the controllers do (headers, body, query, own company - with
 *   entitlement checks), so header-only requests are scoped too.
 * - Users with no SaleAgent link (admins/managers), system-admin sessions with a non-ObjectId id, or requests
 *   with no resolvable business stay unscoped (both null).
 * - FAIL CLOSED: if a lookup errors, the error is propagated (never silently granting full visibility).
 */
export const attachAgentScope = async (req, _res, next) => {
  try {
    req.saleAgentSelf = null;
    req.saleAgentId   = null;
    const userId     = currentUserId(req);
    const businessId = resolveBusinessId(req);
    if (!userId || !businessId || !mongoose.Types.ObjectId.isValid(businessId)) return next();

    const agent = await SaleAgent.findOne({ business: businessId, userId }).select("_id status").lean();
    if (!agent) return next();

    // An agent switched to Inactive (left the company, suspended) loses Property Sales at once, even with a
    // still-valid login. A manager who also sells keeps working (viewAll / admin), only their agent profile is off.
    if (agent.status === "inactive" && !canViewAllSaleRecords(req, businessId)) {
      const err = new Error("Your sales agent profile is inactive — ask a sales manager to reactivate it");
      err.status = 403;
      return next(err);
    }

    req.saleAgentSelf = String(agent._id);
    if ((await getAgentVisibility(businessId)) === "own" && !canViewAllSaleRecords(req, businessId)) {
      req.saleAgentId = req.saleAgentSelf;
    }
    return next();
  } catch (err) {
    return next(err);
  }
};

/**
 * Query fragment restricting a lookup to the caller's own records when they are an agent-scoped user;
 * empty for admins/managers (and for agents when the company shows agents everything). Spread into a filter:
 *   Model.findOne({ _id, business, ...agentFilter(req, 'assignedAgent') })
 */
export const agentFilter = (req, field = "agent") => (req.saleAgentId ? { [field]: req.saleAgentId } : {});

/**
 * Route guard for actions an own-records-only sales agent never performs, whatever their permission map says
 * (agent records, project inventory and bulk price changes, price approval, bulk imports). Put it after
 * attachAgentScope. Managers, admins and companies on Agent visibility "all" pass straight through.
 */
export const blockScopedAgent = (message = "Sales agents can't do this — ask a sales manager") => (req, _res, next) => {
  if (!req.saleAgentId) return next();
  const err = new Error(message);
  err.status = 403;
  return next(err);
};

/**
 * Like blockScopedAgent, but lets a scoped agent through when they were explicitly granted resource.action.
 */
export const blockScopedAgentUnless = (resource, action, message) => (req, _res, next) => {
  if (!req.saleAgentId || hasExplicitSaleGrant(req, resolveBusinessId(req), resource, action)) return next();
  const err = new Error(message || "Sales agents can't do this — ask a sales manager");
  err.status = 403;
  return next(err);
};

// Ids of the scoped agent's own deals / leads, or null when the caller is unscoped. Used to scope records that
// belong to a deal or lead (payments, schedule items, activities, report figures).
export const ownDealIds = async (req, business) =>
  req.saleAgentId ? SaleDeal.distinct("_id", { business, agent: req.saleAgentId }) : null;
export const ownLeadIds = async (req, business) =>
  req.saleAgentId ? SaleLead.distinct("_id", { business, assignedAgent: req.saleAgentId }) : null;

/**
 * Buyer filter fragment for an agent-scoped caller ({} when unscoped). A scoped agent sees a buyer when they
 * are the buyer's responsible agent, or when they already work with that buyer through one of their own
 * offers, deals or converted leads — so buyers created before buyers had an owner never vanish from the
 * agent who actually sells to them. Spread into a SaleBuyer filter (wrap with andInto when the filter
 * already has an $or).
 */
export const ownBuyerFilter = async (req, business) => {
  if (!req.saleAgentId) return {};
  const agent = req.saleAgentId;
  const [offerBuyers, dealBuyers, leadBuyers] = await Promise.all([
    SaleOffer.distinct("buyer", { business, agent }),
    SaleDeal.distinct("buyer", { business, agent }),
    SaleLead.distinct("convertedBuyer", { business, assignedAgent: agent, convertedBuyer: { $ne: null } }),
  ]);
  const ids = [...offerBuyers, ...dealBuyers, ...leadBuyers].filter(Boolean);
  return { $or: [{ assignedAgent: agent }, ...(ids.length ? [{ _id: { $in: ids } }] : [])] };
};

// Whether one buyer is visible to the caller (always true when unscoped). Used to stop a scoped agent from
// attaching someone else's buyer to their own offer/deal by id and reading that buyer back through it.
export const canAccessBuyer = async (req, business, buyerId) => {
  if (!req.saleAgentId) return true;
  const SaleBuyer = mongoose.model("SaleBuyer");
  return Boolean(await SaleBuyer.exists({ _id: buyerId, business, ...(await ownBuyerFilter(req, business)) }));
};
