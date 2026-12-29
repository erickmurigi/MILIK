import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleCommission from "../models/SaleCommission.js";
import SaleOffer from "../models/SaleOffer.js";
import { currentUserId, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import { recalculateCommissionsForAgent } from "../services/commissionRecalculateService.js";
import SaleLead from "../models/SaleLead.js";
import SaleBuyer from "../models/SaleBuyer.js";
import User from "../../../models/User.js";
import { getAccessibleCompanyIds } from "../../../utils/permissionControl.js";
import { logAuditEvent, logAuditEvents } from "../../../utils/auditLogger.js";
import { grantDefaultAgentRights } from "../services/agentDefaultRights.js";
import { AGENT_WHT_MODES, resyncOpenCommissionWht } from "../services/commissionWht.js";
import { WHT_MAX_RATE } from "../../../utils/withholdingTax.js";
import { cleanPartyFields } from "../services/partyFields.js";

// Only these fields can be written through the API — never business/agentNumber/createdBy or anything
// else a client might send.
const AGENT_FIELDS = ["fullName", "phone", "email", "idNumber", "kraPin", "payeeBank", "commissionRate", "commissionType", "status", "agentType", "userId", "notes", "whtMode", "whtRate", "whtCertificate"];
const sanitizeAgentBody = (body = {}) => {
  const out = Object.fromEntries(Object.entries(body).filter(([k]) => AGENT_FIELDS.includes(k)));
  if ("userId" in out)         out.userId         = out.userId || null;
  if ("commissionRate" in out) out.commissionRate = out.commissionRate !== "" && out.commissionRate != null ? Number(out.commissionRate) : 0;
  if ("whtMode" in out && !AGENT_WHT_MODES.includes(out.whtMode)) out.whtMode = "default";
  if ("whtRate" in out) out.whtRate = out.whtRate === "" || out.whtRate == null ? null : Number(out.whtRate);
  if ("whtCertificate" in out) out.whtCertificate = String(out.whtCertificate ?? "").trim().slice(0, 60);
  const partyErr = cleanPartyFields(out); // KRA PIN format, payout details shape
  if (partyErr) throw createError(400, partyErr);
  return out;
};

// A custom WHT rate must be a real percentage; returns an error message or null
const whtSettingError = (agent) => {
  if (agent.whtMode !== "custom") return null;
  const rate = agent.whtRate;
  return rate == null || !Number.isFinite(rate) || rate < 0 || rate > WHT_MAX_RATE ? `Enter the agent's WHT rate (0 to ${WHT_MAX_RATE}%)` : null;
};

// What an agent-scoped sales executive may see of OTHER agents (enough to pick an agent and contact them) —
// never their ID number, commission terms, notes or which login they use.
const PUBLIC_AGENT_FIELDS = ["_id", "agentNumber", "fullName", "phone", "email", "agentType", "status", "dealCount"];
const forScopedViewer = (req, agent) =>
  !req.saleAgentId || String(agent._id) === String(req.saleAgentSelf)
    ? agent
    : Object.fromEntries(Object.entries(agent).filter(([k]) => PUBLIC_AGENT_FIELDS.includes(k)));

// A login can be linked to an agent only if it belongs to this company and isn't already another agent's
// login here. Returns an error message, or null when the link is fine.
const userLinkError = async (business, userId, agentId = null) => {
  if (!userId) return null;
  if (!mongoose.Types.ObjectId.isValid(String(userId))) return "Choose a valid user account to link";
  const user = await User.findById(userId).select("company primaryCompany accessibleCompanies companyAssignments isActive").lean();
  if (!user || !getAccessibleCompanyIds(user).includes(String(business))) {
    return "That user account doesn't belong to this company";
  }
  const taken = await SaleAgent.findOne({ business, userId, ...(agentId && { _id: { $ne: agentId } }) }).select("fullName agentNumber").lean();
  if (taken) return `That user account is already linked to agent ${taken.fullName} (${taken.agentNumber}) — unlink it there first`;
  return null;
};

// Agent records hold commission terms and the login link that decides what a sales executive can see, so a
// scoped sales executive (own-records-only) never edits agents — not even their own, or they could unlink
// their login and see every customer, or raise their own commission rate.
const scopedAgentWriteError = (req) =>
  req.saleAgentId ? createError(403, "Sales agents can't change agent records — ask a sales manager") : null;

export const listAgents = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const bId = new mongoose.Types.ObjectId(String(business));
    const { search = "", status = "", commissionType = "", page = 1, limit = 50 } = req.query;
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);
    const filter = { business };
    if (status)         filter.status         = status;
    if (commissionType) filter.commissionType = commissionType;
    if (search.trim()) {
      filter.$text = { $search: search.trim() };
    }
    const [agents, total, statsRaw] = await Promise.all([
      SaleAgent.find(filter).sort({ createdAt: -1 }).skip((pageNum - 1) * limitNum).limit(limitNum).lean(),
      SaleAgent.countDocuments(filter),
      SaleAgent.aggregate([
        { $match: { business: bId } },
        { $group: { _id: "$status", count: { $sum: 1 }, avgRate: { $avg: "$commissionRate" } } },
      ]),
    ]);
    // Deal counts only for this page's agents (not the tenant's whole deal collection)
    const dealCountsRaw = agents.length
      ? await SaleDeal.aggregate([
          { $match: { business: bId, agent: { $in: agents.map((a) => a._id) } } },
          { $group: { _id: "$agent", dealCount: { $sum: 1 } } },
        ])
      : [];
    const statsMap     = Object.fromEntries(statsRaw.map((s) => [s._id, { count: s.count, avgRate: s.avgRate }]));
    const dealCountMap = Object.fromEntries(dealCountsRaw.map((d) => [String(d._id), d.dealCount]));
    const stats = {
      active:   statsMap.active   || { count: 0, avgRate: 0 },
      inactive: statsMap.inactive || { count: 0, avgRate: 0 },
    };
    const data = agents.map((a) => forScopedViewer(req, { ...a, dealCount: dealCountMap[String(a._id)] || 0 }));
    // Average commission rates are other agents' terms — not for an own-records-only sales executive.
    const visibleStats = req.saleAgentId
      ? { active: { count: stats.active.count }, inactive: { count: stats.inactive.count } }
      : stats;
    res.status(200).json({ data, total, page: pageNum, pages: Math.ceil(total / limitNum) || 1, stats: visibleStats });
  } catch (err) {
    next(err);
  }
};

// The caller's own sales-agent profile and whether they are kept to their own records — lets the client hide
// manager-only controls (assigning customers, editing agents). Display only: the server enforces the scope.
export const getMyAgentScope = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const agent = req.saleAgentSelf
      ? await SaleAgent.findOne({ _id: req.saleAgentSelf, business }).select("fullName agentNumber agentType status").lean()
      : null;
    res.status(200).json({ agent, ownRecordsOnly: Boolean(req.saleAgentId) });
  } catch (err) {
    next(err);
  }
};

export const getAgent = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const agent = await SaleAgent.findOne({ _id: req.params.id, business }).lean();
    if (!agent) return next(createError(404, "Agent not found"));
    res.status(200).json(forScopedViewer(req, agent));
  } catch (err) {
    next(err);
  }
};

export const createAgent = async (req, res, next) => {
  try {
    const scopedErr = scopedAgentWriteError(req);
    if (scopedErr) return next(scopedErr);
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const body = sanitizeAgentBody(req.body);
    const whtErr = whtSettingError(body);
    if (whtErr) return next(createError(400, whtErr));
    const linkErr = await userLinkError(business, body.userId);
    if (linkErr) return next(createError(400, linkErr));
    const agentNumber = await generateSequentialNumber(SaleAgent, business, "AGT");
    const agent = await SaleAgent.create({
      ...body,
      business,
      agentNumber,
      createdBy: userId,
      updatedBy: userId,
    });
    if (agent.userId) {
      await logAuditEvent({
        req, company: business, action: "propertySale.agents.link_user", category: "propertySale",
        targetType: "SaleAgent", targetId: agent._id, targetName: agent.agentNumber,
        message: `Linked a user account to new agent ${agent.fullName}`,
        changes: [{ field: "userId", from: null, to: String(agent.userId) }],
      });
      await grantDefaultAgentRights({ business, userId: agent.userId });
    }
    res.status(201).json(agent);
  } catch (err) {
    next(err);
  }
};

export const updateAgent = async (req, res, next) => {
  try {
    const scopedErr = scopedAgentWriteError(req);
    if (scopedErr) return next(scopedErr);
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const updates = sanitizeAgentBody(req.body);

    const before = await SaleAgent.findOne({ _id: req.params.id, business }).select("commissionRate commissionType userId fullName agentNumber agentType whtMode whtRate").lean();
    if (!before) return next(createError(404, "Agent not found"));
    const whtErr = whtSettingError({ whtMode: updates.whtMode ?? before.whtMode, whtRate: "whtRate" in updates ? updates.whtRate : before.whtRate });
    if (whtErr) return next(createError(400, whtErr));
    const linkChanged = "userId" in updates && String(updates.userId || "") !== String(before.userId || "");
    if (linkChanged) {
      const linkErr = await userLinkError(business, updates.userId, before._id);
      if (linkErr) return next(createError(400, linkErr));
    }

    const agent = await SaleAgent.findOneAndUpdate(
      { _id: req.params.id, business },
      { ...updates, updatedBy: userId },
      { new: true, runValidators: true }
    ).lean();
    if (!agent) return next(createError(404, "Agent not found"));

    // The login link decides what that person can see, so every change to it is on the audit trail.
    if (linkChanged) {
      await logAuditEvent({
        req, company: business, action: "propertySale.agents.link_user", category: "propertySale",
        targetType: "SaleAgent", targetId: agent._id, targetName: agent.agentNumber,
        message: updates.userId
          ? `Linked a user account to agent ${agent.fullName}`
          : `Unlinked the user account from agent ${agent.fullName}`,
        changes: [{ field: "userId", from: before.userId ? String(before.userId) : null, to: updates.userId ? String(updates.userId) : null }],
      });
      if (updates.userId) await grantDefaultAgentRights({ business, userId: updates.userId });
    }

    // Every one of this agent's still-open commissions picks up the new rate immediately — otherwise a
    // commission created before this correction stays stuck at the old figures forever (the manual
    // Recalculate action on the Commissions page is only a fallback now, not the normal way this happens).
    const rateChanged = ("commissionRate" in updates && before.commissionRate !== agent.commissionRate)
      || ("commissionType" in updates && before.commissionType !== agent.commissionType);
    // Their open commissions follow a change to how WHT applies to them (type, exempt, own rate)
    const whtChanged = ["agentType", "whtMode", "whtRate"].some((k) => k in updates && String(before[k] ?? "") !== String(agent[k] ?? ""));
    if (whtChanged) await resyncOpenCommissionWht({ business, agentIds: [agent._id], userId });

    if (rateChanged) {
      await recalculateCommissionsForAgent({
        businessId: business, agentId: agent._id, userId,
        commissionRate: agent.commissionRate, commissionType: agent.commissionType,
      });
    }

    res.status(200).json(agent);
  } catch (err) {
    next(err);
  }
};

// Transfer an agent's book (managers only): move every lead and customer from one agent to another — the
// usual step when an agent leaves or goes on long leave. Offers, deals and commissions deliberately stay with
// the original agent, so commission history and who-sold-what reporting are never rewritten.
export const transferAgentBook = async (req, res, next) => {
  try {
    const scopedErr = scopedAgentWriteError(req);
    if (scopedErr) return next(scopedErr);
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const toId = req.body?.toAgent;
    const reason = String(req.body?.reason || "").trim();
    if (!reason) return next(createError(400, "Give a reason for the transfer"));
    if (!toId || !mongoose.Types.ObjectId.isValid(String(toId))) return next(createError(400, "Choose the agent to transfer to"));
    if (String(toId) === String(req.params.id)) return next(createError(400, "Choose a different agent to transfer to"));
    const [from, to] = await Promise.all([
      SaleAgent.findOne({ _id: req.params.id, business }).select("fullName agentNumber").lean(),
      SaleAgent.findOne({ _id: toId, business, status: "active" }).select("fullName agentNumber").lean(),
    ]);
    if (!from) return next(createError(404, "Agent not found"));
    if (!to) return next(createError(400, "The agent to transfer to wasn't found or is inactive"));

    // who moves, read first so every lead and customer keeps its own ownership history
    const [movingLeads, movingBuyers] = await Promise.all([
      SaleLead.find({ business, assignedAgent: from._id }).select("_id leadNumber fullName").lean(),
      SaleBuyer.find({ business, assignedAgent: from._id }).select("_id buyerNumber fullName").lean(),
    ]);
    const [leads, buyers] = await Promise.all([
      SaleLead.updateMany({ business, _id: { $in: movingLeads.map((l) => l._id) }, assignedAgent: from._id }, { $set: { assignedAgent: to._id, updatedBy: userId } }),
      SaleBuyer.updateMany({ business, _id: { $in: movingBuyers.map((b) => b._id) }, assignedAgent: from._id }, { $set: { assignedAgent: to._id, updatedBy: userId } }),
    ]);
    const moved = (kind, label) => (r) => ({
      action: `propertySale.${kind}.reassign`,
      targetType: kind === "leads" ? "SaleLead" : "SaleBuyer", targetId: r._id, targetName: r[label],
      message: `Moved ${kind === "leads" ? "lead" : "customer"} ${r.fullName} from ${from.fullName} to ${to.fullName} — ${reason} (agent transfer)`,
      changes: [{ field: "assignedAgent", from: String(from._id), to: String(to._id) }],
      metadata: { reason, transfer: true },
    });
    await logAuditEvents({
      req, company: business, category: "propertySale",
      entries: [...movingLeads.map(moved("leads", "leadNumber")), ...movingBuyers.map(moved("buyers", "buyerNumber"))],
    });
    await logAuditEvent({
      req, company: business, action: "propertySale.agents.transfer_book", category: "propertySale",
      targetType: "SaleAgent", targetId: from._id, targetName: from.agentNumber,
      message: `Transferred ${leads.modifiedCount} lead(s) and ${buyers.modifiedCount} customer(s) from ${from.fullName} to ${to.fullName} — ${reason}`,
      changes: [{ field: "assignedAgent", from: String(from._id), to: String(to._id) }],
      metadata: { reason, leads: leads.modifiedCount, buyers: buyers.modifiedCount },
    });
    res.status(200).json({ leads: leads.modifiedCount, buyers: buyers.modifiedCount, to: to.fullName });
  } catch (err) {
    next(err);
  }
};

export const deleteAgent = async (req, res, next) => {
  try {
    const scopedErr = scopedAgentWriteError(req);
    if (scopedErr) return next(scopedErr);
    const business = resolveActiveBusinessId(req);
    const agent = await SaleAgent.findOne({ _id: req.params.id, business });
    if (!agent) return next(createError(404, "Agent not found"));

    // Deleting a linked agent would silently turn that login into an unscoped one that sees every customer.
    if (agent.userId) {
      return next(createError(400, "This agent is linked to a user account — set them Inactive instead, or unlink the user account first"));
    }
    const [deals, commissions, offers, leads, buyers] = await Promise.all([
      SaleDeal.countDocuments({ business, agent: agent._id }),
      SaleCommission.countDocuments({ business, agent: agent._id }),
      SaleOffer.countDocuments({ business, agent: agent._id }),
      SaleLead.countDocuments({ business, assignedAgent: agent._id }),
      SaleBuyer.countDocuments({ business, assignedAgent: agent._id }),
    ]);
    if (deals > 0 || commissions > 0 || offers > 0 || leads > 0 || buyers > 0) {
      return next(createError(400, `Cannot delete agent with existing records (${deals} deals, ${commissions} commissions, ${offers} offers, ${leads} leads, ${buyers} buyers) — set them Inactive instead`));
    }

    await agent.deleteOne();
    res.status(200).json({ message: "Agent deleted" });
  } catch (err) {
    next(err);
  }
};
