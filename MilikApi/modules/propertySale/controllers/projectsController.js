import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import { logAuditEvent, logAuditEvents } from "../../../utils/auditLogger.js";
import SaleProject, { PROJECT_STATUSES } from "../models/SaleProject.js";
import { SALES_MODES, MONEY_COLLECTORS, effectiveSalesMode, expectedCollectionMethod, projectModeProblem } from "../services/projectMode.js";
import SaleListing from "../models/SaleListing.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleOffer from "../models/SaleOffer.js";
import SalePayment from "../models/SalePayment.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleAdvocate from "../models/SaleAdvocate.js";
import Property from "../../../models/Property.js";
import {
  currentUserId, escapeRegex, generateSequentialNumber, reserveSequentialNumberBlock, resolveActiveBusinessId,
} from "../services/businessScope.js";
import { agentFilter } from "../middleware/agentScope.js";
import { ownAdvocateProjectIds } from "../middleware/advocateScope.js";
import { deleteImageFile } from "../middleware/listingImageUpload.js";
import { withEffectiveAgent } from "../services/listingAgent.js";
import { cleanAttributes, typeValue } from "../services/listingAttributes.js";
import SaleSettings from "../models/SaleSettings.js";
import { recomputeUnearnedAgencyCommissions } from "../services/depositOnlyService.js";

const MAX_UNITS_PER_REQUEST = 500;
const MAX_UNITS_LISTED = 2000;
// generateUnits: the numbered from..to span may legitimately be much wider than what gets created
// (e.g. restating "1..547" to add a few units at the tail of an already-populated project) — this
// only bounds how large a number range/query we're willing to build, not how many units are created
const MAX_RANGE_SPAN = 5000;
const DAY_MS = 86_400_000;
const NUMERIC_ORDER = { locale: "en", numericOrdering: true };
const UNIT_STATUSES = ["available", "reserved", "under_contract", "sold", "withdrawn"];

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const round1 = (n) => Math.round((Number(n) + Number.EPSILON) * 10) / 10;
const toObjectId = (v) => new mongoose.Types.ObjectId(String(v));
const optionalNumber = (v) => (v === "" || v == null ? null : Number(v));

// Fields an admin can set on a project (status only changes through archive, numbers only through the sequence)
const PROJECT_FIELDS = [
  "name", "description", "location", "town", "county", "country", "currency", "assignedAgent", "owner", "assignedAdvocate",
  "launchDate", "targetUnits", "targetValue", "notes", "pmsProperty",
  // collection + agency commission terms (deals snapshot them at creation, so a change only affects new deals)
  "collectionMode", "defaultDepositPct", "agencyCommissionRate", "agencyCommissionType", "agencyCommissionBasis",
  "salesMode", "moneyCollectedBy",
];
const AGENT_FIELDS = "fullName agentNumber phone";
const OWNER_FIELDS = "fullName ownerNumber phone";
const ADVOCATE_FIELDS = "fullName advocateNumber firm phone";

const pickProjectBody = (body = {}) => {
  const out = {};
  for (const key of PROJECT_FIELDS) if (key in body) out[key] = body[key];
  if ("name" in out) out.name = String(out.name ?? "").trim();
  if ("assignedAgent" in out) out.assignedAgent = out.assignedAgent || null;
  if ("owner" in out) out.owner = out.owner || null;
  if ("assignedAdvocate" in out) out.assignedAdvocate = out.assignedAdvocate || null;
  if ("pmsProperty" in out) out.pmsProperty = out.pmsProperty || null;
  if ("launchDate" in out) out.launchDate = out.launchDate || null;
  if ("targetUnits" in out) out.targetUnits = optionalNumber(out.targetUnits);
  if ("targetValue" in out) out.targetValue = optionalNumber(out.targetValue);
  if ("collectionMode" in out) out.collectionMode = out.collectionMode === "deposit_only" ? "deposit_only" : "full_price";
  if ("defaultDepositPct" in out) out.defaultDepositPct = optionalNumber(out.defaultDepositPct) ?? 5;
  if ("agencyCommissionRate" in out) out.agencyCommissionRate = optionalNumber(out.agencyCommissionRate);
  if ("agencyCommissionType" in out) out.agencyCommissionType = ["percentage", "flat"].includes(out.agencyCommissionType) ? out.agencyCommissionType : null;
  if ("agencyCommissionBasis" in out) out.agencyCommissionBasis = out.agencyCommissionBasis === "deposit" ? "deposit" : "price";
  if ("moneyCollectedBy" in out) out.moneyCollectedBy = MONEY_COLLECTORS.includes(out.moneyCollectedBy) ? out.moneyCollectedBy : null;
  if ("salesMode" in out) {
    out.salesMode = SALES_MODES.includes(out.salesMode) ? out.salesMode : null;
    // deal/payment code reads collectionMode, so it always follows the mode
    if (out.salesMode) out.collectionMode = out.salesMode === "deposit_only" ? "deposit_only" : "full_price";
    if (out.salesMode === "deposit_only") out.moneyCollectedBy = null;
  }
  return out;
};

const validateTargets = (data) => {
  for (const key of ["targetUnits", "targetValue"]) {
    if (data[key] != null && (!Number.isFinite(data[key]) || data[key] < 0)) return `${key === "targetUnits" ? "Target units" : "Target value"} must be a number of 0 or more`;
  }
  if (data.defaultDepositPct != null && (!Number.isFinite(data.defaultDepositPct) || data.defaultDepositPct <= 0 || data.defaultDepositPct > 100)) {
    return "Default deposit % must be more than 0 and at most 100";
  }
  if (data.agencyCommissionRate != null && (!Number.isFinite(data.agencyCommissionRate) || data.agencyCommissionRate < 0)) {
    return "Agency commission rate must be a number of 0 or more";
  }
  if (data.agencyCommissionRate != null && (data.agencyCommissionType || "percentage") === "percentage" && data.agencyCommissionRate > 100) {
    return "A percentage agency commission can't be more than 100%";
  }
  return null;
};

// Once a project has deals, how it sells and for whom are fixed: every deal (and its postings) was
// made on those terms — switching would leave old deals' money in the wrong accounts (UMOJA ONE was
// switched to deposit-only after two full-price deals had been paid). Once it has payments, who
// collects the money is fixed too; a one-off exception is a payment with a reason instead.
const projectLockProblem = async (business, project, merged) => {
  const modeChanged = effectiveSalesMode(project) !== effectiveSalesMode(merged)
    || String(project.owner || "") !== String(merged.owner || "");
  const collectorChanged = expectedCollectionMethod(project) !== expectedCollectionMethod(merged);
  if (!modeChanged && !collectorChanged) return null;
  const listingIds = await SaleListing.distinct("_id", { business, project: project._id });
  if (!listingIds.length) return null;
  if (modeChanged && (await SaleDeal.exists({ business, listing: { $in: listingIds }, status: { $ne: "cancelled" } }))) {
    return "This project already has deals, so how it sells and the owner can't change — those deals were made on the current terms";
  }
  // Setting it for the first time on an older project is fine as long as every payment so far matches it
  const newMethod = expectedCollectionMethod(merged);
  const paymentFilter = { business, listing: { $in: listingIds }, status: { $ne: "cancelled" } };
  if (!expectedCollectionMethod(project) && newMethod) paymentFilter.collectionMethod = { $ne: newMethod };
  if (collectorChanged && (await SalePayment.exists(paymentFilter))) {
    return "This project already has buyer payments, so who collects the money can't change. Record a one-off exception on the payment itself (it asks for a reason)";
  }
  return null;
};

// A project's default agent must be an active agent of the same company
const agentProblem = async (business, agentId) => {
  if (!agentId) return null;
  if (!mongoose.isValidObjectId(String(agentId))) return "Assigned agent not found or inactive";
  const agent = await SaleAgent.findOne({ _id: agentId, business, status: "active" }).select("_id").lean();
  return agent ? null : "Assigned agent not found or inactive";
};

// A project's owner must be an active owner of the same company
const ownerProblem = async (business, ownerId) => {
  if (!ownerId) return null;
  if (!mongoose.isValidObjectId(String(ownerId))) return "Owner not found or inactive";
  const owner = await SaleOwner.findOne({ _id: ownerId, business, status: "active" }).select("_id").lean();
  return owner ? null : "Owner not found or inactive";
};

// A project's assigned advocate must be an active advocate of the same company
const advocateProblem = async (business, advocateId) => {
  if (!advocateId) return null;
  if (!mongoose.isValidObjectId(String(advocateId))) return "Assigned advocate not found or inactive";
  const advocate = await SaleAdvocate.findOne({ _id: advocateId, business, status: "active" }).select("_id").lean();
  return advocate ? null : "Assigned advocate not found or inactive";
};

// A project's linked PMS property must be a real property of the same company
const pmsPropertyProblem = async (business, propertyId) => {
  if (!propertyId) return null;
  if (!mongoose.isValidObjectId(String(propertyId))) return "Selected PMS property not found";
  const property = await Property.findOne({ _id: propertyId, business }).select("_id").lean();
  return property ? null : "Selected PMS property not found";
};

const findProject = (business, id) =>
  mongoose.isValidObjectId(String(id)) ? SaleProject.findOne({ _id: id, business }) : Promise.resolve(null);

const nameTaken = (business, name, exceptId) =>
  SaleProject.exists({
    business,
    name: new RegExp(`^${escapeRegex(name)}$`, "i"),
    ...(exceptId && { _id: { $ne: exceptId } }),
  });

// Unit counts and inventory value by status -> the figures shown on the project list and page
const summarise = (rows) => {
  const units = { total: 0, available: 0, reserved: 0, under_contract: 0, sold: 0, withdrawn: 0 };
  const value = { total: 0, sold: 0 };
  for (const r of rows) {
    units[r.status] = (units[r.status] || 0) + r.count;
    units.total += r.count;
    value.total += r.value;
    if (r.status === "sold") value.sold += r.value;
  }
  const sellable = units.total - units.withdrawn;
  return { units, value, sellThrough: sellable > 0 ? round1((units.sold / sellable) * 100) : 0 };
};

const statusRows = (business, projectIds) =>
  SaleListing.aggregate([
    { $match: { business: toObjectId(business), project: { $in: projectIds } } },
    { $group: { _id: { project: "$project", status: "$status" }, count: { $sum: 1 }, value: { $sum: "$askingPrice" } } },
  ]);

export const listProjects = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { search = "", status = "" } = req.query;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);

    const filter = { business };
    if (PROJECT_STATUSES.includes(status)) filter.status = status;
    if (search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      filter.$or = [{ name: rx }, { projectNumber: rx }, { location: rx }, { town: rx }];
    }
    // advocate-scoped user (mandatory, ungated): projects they're the default advocate for, union
    // projects reached via their own explicitly-assigned deals (see ownAdvocateProjectIds)
    if (req.saleAdvocateId) filter._id = { $in: await ownAdvocateProjectIds(req, business) };

    const [projects, total] = await Promise.all([
      SaleProject.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate("assignedAgent", AGENT_FIELDS).populate("owner", OWNER_FIELDS).populate("assignedAdvocate", ADVOCATE_FIELDS).lean(),
      SaleProject.countDocuments(filter),
    ]);

    const rows = projects.length ? await statusRows(business, projects.map((p) => p._id)) : [];
    const byProject = new Map();
    for (const r of rows) {
      const key = String(r._id.project);
      if (!byProject.has(key)) byProject.set(key, []);
      byProject.get(key).push({ status: r._id.status, count: r.count, value: r.value });
    }
    const data = projects.map((p) => ({ ...p, ...summarise(byProject.get(String(p._id)) || []) }));

    res.status(200).json({ data, total, page, pages: Math.ceil(total / limit) || 1 });
  } catch (err) {
    next(err);
  }
};

// Sales performance of one project, derived from its units, deals and payments. In "own" visibility mode an agent's
// deal/payment figures cover only their own deals (unit counts stay shared, like listings). The caller already
// 404s a non-own project for an advocate-scoped user (getProject), but a deal inside it can still be explicitly
// reassigned to a DIFFERENT advocate (SaleDeal.advocate overrides the project default) — excluded here the same
// way advocateProjectFilter excludes it everywhere else, so these figures don't count another firm's deal.
const projectPerformance = async (req, business, project, units) => {
  const unitById = new Map(units.map((u) => [String(u._id), u]));
  const advocateOwnFilter = req.saleAdvocateId ? { $or: [{ advocate: req.saleAdvocateId }, { advocate: null }] } : {};
  const deals = units.length
    ? await SaleDeal.find({ business, listing: { $in: units.map((u) => u._id) }, status: { $in: ["active", "closed"] }, ...agentFilter(req), ...advocateOwnFilter })
        .select("listing agent agreedPrice status dealDate actualClosingDate updatedAt")
        .lean()
    : [];

  const collectedRows = deals.length
    ? await SalePayment.aggregate([
        { $match: { business: toObjectId(business), status: "paid", deal: { $in: deals.map((d) => d._id) } } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
    : [];

  let booked = 0, closedValue = 0, closedCount = 0, askingOfDealt = 0, daysSum = 0, daysCount = 0;
  const monthly = new Map();
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    monthly.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, { month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, booked: 0, bookedValue: 0, closed: 0, closedValue: 0 });
  }
  const monthKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  const agents = new Map();

  for (const d of deals) {
    const unit = unitById.get(String(d.listing));
    booked += d.agreedPrice;
    askingOfDealt += unit?.askingPrice || 0;

    const bookedAt = monthly.get(monthKey(new Date(d.dealDate || d.updatedAt)));
    if (bookedAt) { bookedAt.booked += 1; bookedAt.bookedValue += d.agreedPrice; }

    if (d.status === "closed") {
      closedCount += 1;
      closedValue += d.agreedPrice;
      const closedAt = new Date(d.actualClosingDate || d.updatedAt);
      const bucket = monthly.get(monthKey(closedAt));
      if (bucket) { bucket.closed += 1; bucket.closedValue += d.agreedPrice; }
      const listed = unit?.listedDate ? new Date(unit.listedDate) : null;
      if (listed && closedAt >= listed) { daysSum += (closedAt - listed) / DAY_MS; daysCount += 1; }
    }

    if (d.agent) {
      const key = String(d.agent);
      const row = agents.get(key) || { agent: d.agent, deals: 0, closed: 0, value: 0 };
      row.deals += 1;
      row.value += d.agreedPrice;
      if (d.status === "closed") row.closed += 1;
      agents.set(key, row);
    }
  }

  const agentDocs = agents.size ? await SaleAgent.find({ _id: { $in: [...agents.values()].map((a) => a.agent) } }).select("fullName agentNumber").lean() : [];
  const agentName = new Map(agentDocs.map((a) => [String(a._id), a]));
  const collected = collectedRows[0]?.total || 0;

  return {
    scoped: Boolean(req.saleAgentId),
    booked: round2(booked),
    collected: round2(collected),
    outstanding: round2(Math.max(0, booked - collected)),
    closedDeals: closedCount,
    closedValue: round2(closedValue),
    // agreed price as a share of asking price across the deals: below 100 means discounting
    priceRealisation: askingOfDealt > 0 ? round1((booked / askingOfDealt) * 100) : null,
    avgDaysToSell: daysCount > 0 ? Math.round(daysSum / daysCount) : null,
    monthly: [...monthly.values()].map((m) => ({ ...m, bookedValue: round2(m.bookedValue), closedValue: round2(m.closedValue) })),
    byAgent: [...agents.values()]
      .map((a) => ({ agent: agentName.get(String(a.agent)) || { _id: a.agent, fullName: "Unknown" }, deals: a.deals, closed: a.closed, value: round2(a.value) }))
      .sort((x, y) => y.value - x.value),
  };
};

// advocate-scoped user (mandatory, ungated) can see a project either because it defaults to them
// directly, or — per ownAdvocateProjectIds — because one of their own explicitly-assigned deals sits
// on a unit inside it; either way the whole project (and its units/owner) becomes visible to them, the
// same "deal assignment unlocks the project" rule used throughout advocateScope.js. Not just filtered
// from a list — scoped out as 404 here too, matching every other advocate-scoped lookup in this module.
const advocateCanSeeProject = async (req, business, project) => {
  if (!req.saleAdvocateId) return true;
  if (String(project.assignedAdvocate || "") === req.saleAdvocateId) return true;
  const projectIds = await ownAdvocateProjectIds(req, business);
  return projectIds.some((id) => String(id) === String(project._id));
};

export const getProject = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));
    if (!(await advocateCanSeeProject(req, business, project))) {
      return next(createError(404, "Project not found"));
    }

    const units = await SaleListing.find({ business, project: project._id }).select("askingPrice listedDate status").lean();
    // Counts and values come from the units already loaded for the performance figures (no second query)
    const byStatus = new Map();
    for (const u of units) {
      const row = byStatus.get(u.status) || { status: u.status, count: 0, value: 0 };
      row.count += 1;
      row.value += u.askingPrice || 0;
      byStatus.set(u.status, row);
    }
    const summary = summarise([...byStatus.values()]);
    const unitIds = units.map((u) => u._id);
    const [performance, hasDeals, hasPayments] = await Promise.all([
      projectPerformance(req, business, project, units),
      unitIds.length ? SaleDeal.exists({ business, listing: { $in: unitIds }, status: { $ne: "cancelled" } }) : null,
      unitIds.length ? SalePayment.exists({ business, listing: { $in: unitIds }, status: { $ne: "cancelled" } }) : null,
      project.populate("assignedAgent", AGENT_FIELDS),
      project.populate("owner", OWNER_FIELDS),
      project.populate("assignedAdvocate", ADVOCATE_FIELDS),
    ]);

    // What the edit page must show as fixed (same rule projectLockProblem enforces on save)
    const locks = { salesMode: Boolean(hasDeals), moneyCollectedBy: Boolean(hasPayments) };
    res.status(200).json({ ...project.toObject(), ...summary, performance, locks, effectiveSalesMode: effectiveSalesMode(project) });
  } catch (err) {
    next(err);
  }
};

export const createProject = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const data = pickProjectBody(req.body);
    if (!data.name) return next(createError(400, "Project name is required"));
    const targetError = validateTargets(data);
    if (targetError) return next(createError(400, targetError));
    const modeError = projectModeProblem(data);
    if (modeError) return next(createError(400, modeError));
    if (await nameTaken(business, data.name)) return next(createError(409, "A project with this name already exists"));
    const agentError = await agentProblem(business, data.assignedAgent);
    if (agentError) return next(createError(400, agentError));
    const ownerError = await ownerProblem(business, data.owner);
    if (ownerError) return next(createError(400, ownerError));
    const advocateError = await advocateProblem(business, data.assignedAdvocate);
    if (advocateError) return next(createError(400, advocateError));
    const pmsPropertyError = await pmsPropertyProblem(business, data.pmsProperty);
    if (pmsPropertyError) return next(createError(400, pmsPropertyError));

    const projectNumber = await generateSequentialNumber(SaleProject, business, "PRJ");
    const project = await SaleProject.create({ ...data, business, projectNumber, createdBy: userId, updatedBy: userId });
    await Promise.all([project.populate("assignedAgent", AGENT_FIELDS), project.populate("owner", OWNER_FIELDS), project.populate("assignedAdvocate", ADVOCATE_FIELDS)]);
    res.status(201).json({ ...project.toObject(), ...summarise([]) });
  } catch (err) {
    next(err);
  }
};

export const updateProject = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const data = pickProjectBody(req.body);
    if ("name" in data && !data.name) return next(createError(400, "Project name is required"));
    const targetError = validateTargets(data);
    if (targetError) return next(createError(400, targetError));

    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));
    const merged = { ...project.toObject(), ...data };
    // A stored mode wins over a bare deposit-only flag from an older client — the two never disagree
    if (merged.salesMode && "collectionMode" in data) {
      data.collectionMode = merged.collectionMode = merged.salesMode === "deposit_only" ? "deposit_only" : "full_price";
    }
    const modeError = projectModeProblem(merged);
    if (modeError) return next(createError(400, modeError));
    const lockError = await projectLockProblem(business, project, merged);
    if (lockError) return next(createError(409, lockError));
    if (data.name && (await nameTaken(business, data.name, project._id))) return next(createError(409, "A project with this name already exists"));
    // Only a newly chosen agent has to be active: keeping the current one is always allowed
    if (data.assignedAgent && String(data.assignedAgent) !== String(project.assignedAgent || "")) {
      const agentError = await agentProblem(business, data.assignedAgent);
      if (agentError) return next(createError(400, agentError));
    }
    if (data.owner && String(data.owner) !== String(project.owner || "")) {
      const ownerError = await ownerProblem(business, data.owner);
      if (ownerError) return next(createError(400, ownerError));
    }
    if (data.assignedAdvocate && String(data.assignedAdvocate) !== String(project.assignedAdvocate || "")) {
      const advocateError = await advocateProblem(business, data.assignedAdvocate);
      if (advocateError) return next(createError(400, advocateError));
    }
    if (data.pmsProperty && String(data.pmsProperty) !== String(project.pmsProperty || "")) {
      const pmsPropertyError = await pmsPropertyProblem(business, data.pmsProperty);
      if (pmsPropertyError) return next(createError(400, pmsPropertyError));
    }

    project.set({ ...data, updatedBy: userId });
    await project.save();
    // Agency commissions not earned yet follow the project's (possibly new) agency terms
    await recomputeUnearnedAgencyCommissions({ business, project, userId });
    await Promise.all([project.populate("assignedAgent", AGENT_FIELDS), project.populate("owner", OWNER_FIELDS), project.populate("assignedAdvocate", ADVOCATE_FIELDS)]);
    res.status(200).json(project.toObject());
  } catch (err) {
    next(err);
  }
};

export const setProjectArchived = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (typeof req.body?.archived !== "boolean") return next(createError(400, "archived must be true or false"));
    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));
    project.status = req.body.archived ? "archived" : "active";
    project.updatedBy = currentUserId(req);
    await project.save();
    res.status(200).json(project.toObject());
  } catch (err) {
    next(err);
  }
};

// True when any of these listings has an offer or a deal (so it can no longer be removed or moved)
const hasSalesActivity = async (business, listingIds) => {
  if (!listingIds.length) return false;
  const [offer, deal] = await Promise.all([
    SaleOffer.exists({ business, listing: { $in: listingIds } }),
    SaleDeal.exists({ business, listing: { $in: listingIds } }),
  ]);
  return Boolean(offer || deal);
};

export const deleteProject = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));

    const units = await SaleListing.find({ business, project: project._id }).select("status images").lean();
    const ids = units.map((u) => u._id);
    if (units.some((u) => !["available", "withdrawn"].includes(u.status)) || (await hasSalesActivity(business, ids))) {
      return next(createError(409, "This project has units with offers or deals — archive it instead of deleting it"));
    }
    if (ids.length) await SaleListing.deleteMany({ business, project: project._id, _id: { $in: ids } });
    await project.deleteOne();
    // Files are removed last and best-effort: a leftover file is harmless, a missing one would not be
    [...(project.images || []), ...units.flatMap((u) => u.images || [])].forEach(deleteImageFile);
    res.status(200).json({ message: "Project deleted", unitsDeleted: ids.length });
  } catch (err) {
    next(err);
  }
};

export const uploadProjectImages = async (req, res, next) => {
  // The upload middleware has already written the processed images to disk — remove them again
  // whenever they don't end up attached to the project (404, save failure, etc.).
  let attached = false;
  const discardUploads = () => req.files?.forEach((f) => deleteImageFile(f.filename));
  try {
    const business = resolveActiveBusinessId(req);
    if (!req.files?.length) return next(createError(400, "No valid images uploaded"));
    const project = await findProject(business, req.params.id);
    if (!project) {
      discardUploads();
      return next(createError(404, "Project not found"));
    }
    project.images.push(...req.files.map((f) => `/uploads/sale-listings/${f.filename}`));
    project.updatedBy = currentUserId(req);
    await project.save();
    attached = true;
    res.status(200).json({ images: project.images });
  } catch (err) {
    if (!attached) discardUploads();
    next(err);
  }
};

export const removeProjectImage = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { url } = req.body || {};
    if (!url) return next(createError(400, "Image URL required"));
    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));
    if (!project.images.includes(url)) return next(createError(404, "Image not found on this project"));
    project.images = project.images.filter((u) => u !== url);
    project.updatedBy = currentUserId(req);
    await project.save();
    deleteImageFile(url);
    res.status(200).json({ images: project.images });
  } catch (err) {
    next(err);
  }
};

// All units of a project in one response (grid + table), naturally ordered ("2" before "10")
export const listProjectUnits = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));
    if (!(await advocateCanSeeProject(req, business, project))) {
      return next(createError(404, "Project not found"));
    }

    const filter = { business, project: project._id };
    if (UNIT_STATUSES.includes(req.query.status)) filter.status = req.query.status;
    if (req.query.block) filter.block = String(req.query.block);

    await project.populate("assignedAgent", AGENT_FIELDS);
    const projectAgent = project.assignedAgent ? project.assignedAgent.toObject() : null;

    const rows = await SaleListing.find(filter)
        .select("listingNumber title unitNumber block propertyType size sizeUnit askingPrice status assignedAgent titleDeedAvailable")
        .populate("assignedAgent", "fullName agentNumber")
        .sort({ block: 1, unitNumber: 1 })
        .collation(NUMERIC_ORDER)
        .limit(MAX_UNITS_LISTED)
        .lean();
    // A full page means there may be more: only then is the total worth a second query
    const total = rows.length < MAX_UNITS_LISTED ? rows.length : await SaleListing.countDocuments(filter);
    // Units without their own agent show the project's agent (effectiveAgent / agentInherited)
    const data = rows.map((u) => withEffectiveAgent({ ...u, project: { assignedAgent: projectAgent } }))
      .map(({ project: _p, ...unit }) => unit);
    res.status(200).json({ data, total, truncated: total > rows.length });
  } catch (err) {
    next(err);
  }
};

export const generateUnits = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));
    if (project.status === "archived") return next(createError(400, "This project is archived — restore it before adding units"));

    const b = req.body || {};
    const from = Number(b.from);
    const to = Number(b.to);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) return next(createError(400, "Enter a valid unit range (from must be a whole number, and to must not be less than from)"));
    const count = to - from + 1;
    if (count > MAX_RANGE_SPAN) return next(createError(400, `Enter a smaller range (at most ${MAX_RANGE_SPAN} numbers)`));
    const price = Number(b.askingPrice);
    if (b.askingPrice === "" || b.askingPrice == null || !Number.isFinite(price) || price < 0) return next(createError(400, "Asking price must be a number of 0 or more"));
    const pad = Math.min(Math.max(parseInt(b.pad, 10) || 0, 0), 6);
    const prefix = String(b.prefix ?? "").trim().slice(0, 20);
    const block = String(b.block ?? "").trim();

    if (b.assignedAgent) {
      const agent = await SaleAgent.findOne({ _id: b.assignedAgent, business, status: "active" }).select("_id").lean();
      if (!agent) return next(createError(400, "Assigned agent not found or inactive"));
    }

    // Units that already exist in this project are skipped, so re-running a range is safe — and
    // the Floor Plan (below) only has to describe the units actually being created in THIS call,
    // not the whole range's history, so growing a project in batches never means retyping old floors.
    const unitNumbers = [];
    for (let n = from; n <= to; n++) unitNumbers.push(`${prefix}${pad ? String(n).padStart(pad, "0") : n}`);
    const existing = await SaleListing.find({ business, project: project._id, unitNumber: { $in: unitNumbers } }).select("unitNumber").lean();
    const taken = new Set(existing.map((e) => e.unitNumber));
    const newUnitNumbers = unitNumbers.filter((u) => !taken.has(u));
    // The per-call cap is about how many documents get created, not the span of the range typed in —
    // a wide range that's mostly already-existing units (re-stated out of habit) is fine
    if (newUnitNumbers.length > MAX_UNITS_PER_REQUEST) {
      return next(createError(400, `You can generate at most ${MAX_UNITS_PER_REQUEST} new units at a time — this range has ${newUnitNumbers.length} new ones. Narrow the range or split it into smaller runs.`));
    }
    if (!newUnitNumbers.length) return res.status(200).json({ created: 0, skipped: unitNumbers.length, requested: unitNumbers.length });

    // Floor Plan (optional): a list of { floor, count } rows instead of one shared floor for the
    // units this call creates — row 1's `count` units (in creation order) get its floor, the next
    // row's `count` continue from there, and so on. Falls back to the single b.floor value when
    // absent, so a plain single-floor batch (today's exact behavior) needs no floorPlan at all.
    let floorQueue = null;
    if (Array.isArray(b.floorPlan) && b.floorPlan.length) {
      const rows = b.floorPlan.map((r) => ({ floor: String(r?.floor ?? "").trim(), count: parseInt(r?.count, 10) }));
      if (rows.some((r) => !r.floor)) return next(createError(400, "Every floor plan row needs a floor"));
      if (rows.some((r) => !Number.isInteger(r.count) || r.count <= 0)) return next(createError(400, "Every floor plan row needs a valid number of units"));
      const planTotal = rows.reduce((s, r) => s + r.count, 0);
      if (planTotal !== newUnitNumbers.length) {
        const alreadyExist = unitNumbers.length - newUnitNumbers.length;
        const hint = alreadyExist ? ` (${alreadyExist} of ${unitNumbers.length} in this range already exist)` : "";
        return next(createError(400, `Floor plan totals ${planTotal} units, but ${newUnitNumbers.length} new unit(s) will be created${hint} — they must match`));
      }
      floorQueue = [];
      rows.forEach((r) => { for (let i = 0; i < r.count; i++) floorQueue.push(r.floor); });
    }

    const toCreate = newUnitNumbers.map((unitNumber, i) => ({ unitNumber, floor: floorQueue ? floorQueue[i] : undefined }));

    // Custom field values (same for every generated unit; required fields are not enforced here since units differ)
    const propertyType = String(b.propertyType || "plot").trim();
    const typeSettings = await SaleSettings.findOne({ business }).select("propertyTypes").lean();
    const typeDef = (typeSettings?.propertyTypes ?? []).find((t) => typeValue(t.name) === typeValue(propertyType));
    const cleaned = cleanAttributes(typeDef?.fields ?? [], b.attributes, { enforceRequired: false });
    if (cleaned.error) return next(createError(400, cleaned.error));

    const floor = String(b.floor ?? "").trim();
    const base = {
      business,
      project: project._id,
      block,
      floor,
      attributes: cleaned.attributes,
      propertyType,
      size: optionalNumber(b.size),
      sizeUnit: b.sizeUnit || "sqm",
      netArea: optionalNumber(b.netArea),
      balconyArea: optionalNumber(b.balconyArea) ?? 0,
      description: String(b.description ?? "").trim(),
      location: project.location,
      town: project.town,
      county: project.county,
      country: project.country,
      currency: project.currency,
      askingPrice: price,
      negotiable: b.negotiable !== false,
      titleDeedAvailable: b.titleDeedAvailable === true,
      assignedAgent: b.assignedAgent || null,
      createdBy: userId,
      updatedBy: userId,
    };
    // One schema check on a sample unit so a bad size unit or type gives a clear 400 instead of a silent skip
    const sample = new SaleListing({ ...base, floor: toCreate[0].floor ?? floor, listingNumber: "SAMPLE", title: "sample", unitNumber: toCreate[0].unitNumber });
    const invalid = sample.validateSync();
    if (invalid) return next(createError(400, Object.values(invalid.errors)[0]?.message || "Invalid unit details"));

    const numbers = await reserveSequentialNumberBlock(business, "LST", toCreate.length);
    const docs = toCreate.map(({ unitNumber, floor: unitFloor }, i) => ({
      ...base,
      floor: unitFloor ?? floor,
      listingNumber: numbers[i],
      unitNumber,
      title: `${project.name} – ${unitNumber}`,
    }));

    let created = 0;
    try {
      created = (await SaleListing.insertMany(docs, { ordered: false })).length;
    } catch (err) {
      // A concurrent request may have created some of the same unit numbers: keep what was inserted
      if (err?.code === 11000 || err?.writeErrors) created = err.insertedDocs?.length ?? err.result?.insertedCount ?? 0;
      else throw err;
    }
    res.status(201).json({ created, skipped: unitNumbers.length - created, requested: unitNumbers.length });
  } catch (err) {
    next(err);
  }
};

// Group existing standalone listings into a project: items = [{ listingId, unitNumber, block? }]
export const assignUnits = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));
    if (project.status === "archived") return next(createError(400, "This project is archived — restore it before adding units"));

    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return next(createError(400, "Choose at least one listing"));
    if (items.length > MAX_UNITS_PER_REQUEST) return next(createError(400, `You can add at most ${MAX_UNITS_PER_REQUEST} listings at a time`));

    const errors = [];
    const numbers = items.map((it) => String(it?.unitNumber ?? "").trim());
    const existing = await SaleListing.find({ business, project: project._id, unitNumber: { $in: numbers.filter(Boolean) } }).select("unitNumber").lean();
    const taken = new Set(existing.map((e) => e.unitNumber));
    const listingIds = items.map((it) => it?.listingId).filter((id) => mongoose.isValidObjectId(String(id)));
    // An own-records-only agent can only bring in standalone listings assigned to them
    const standalone = new Set(
      (await SaleListing.find({ business, _id: { $in: listingIds }, project: null, ...agentFilter(req, "assignedAgent") }).select("_id").lean()).map((l) => String(l._id))
    );

    const seen = new Set();
    const ops = [];
    items.forEach((it, i) => {
      const unitNumber = numbers[i];
      const listingId = String(it?.listingId ?? "");
      if (!standalone.has(listingId)) {
        return errors.push({ listingId, error: req.saleAgentId ? "Listing not found, not assigned to you, or already in a project" : "Listing not found or already in a project" });
      }
      if (!unitNumber) return errors.push({ listingId, error: "Unit number is required" });
      if (taken.has(unitNumber) || seen.has(unitNumber)) return errors.push({ listingId, error: `Unit number ${unitNumber} is already used in this project` });
      seen.add(unitNumber);
      ops.push({
        updateOne: {
          filter: { _id: listingId, business, project: null },
          update: { $set: { project: project._id, unitNumber, block: String(it.block ?? "").trim() } },
        },
      });
    });

    let assigned = 0;
    if (ops.length) assigned = (await SaleListing.bulkWrite(ops, { ordered: false })).modifiedCount;
    res.status(200).json({ assigned, failed: errors });
  } catch (err) {
    next(err);
  }
};

// Take a unit out of its project (only while it has no offers or deals)
export const detachUnit = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));
    const unit = mongoose.isValidObjectId(String(req.params.listingId))
      ? await SaleListing.findOne({ _id: req.params.listingId, business, project: project._id }).select("status").lean()
      : null;
    if (!unit) return next(createError(404, "Unit not found in this project"));
    if (!["available", "withdrawn"].includes(unit.status) || (await hasSalesActivity(business, [unit._id]))) {
      return next(createError(409, "This unit has offers or a deal — it can't be removed from the project"));
    }
    await SaleListing.updateOne({ _id: unit._id, business }, { $set: { project: null, unitNumber: "", block: "" } });
    res.status(200).json({ message: "Unit removed from the project" });
  } catch (err) {
    next(err);
  }
};

// Bulk price change on units that are still available (sold / reserved / under-contract units are never touched).
// mode: "percent" (value +5 or -10), "amount" (add/subtract), "set" (same price for all). Optional block filter.
export const updateUnitPrices = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));

    const { mode, value, block } = req.body || {};
    const amount = Number(value);
    if (!["percent", "amount", "set"].includes(mode)) return next(createError(400, "mode must be percent, amount or set"));
    if (value === "" || value == null || !Number.isFinite(amount)) return next(createError(400, "Enter a valid number"));
    if (mode === "percent" && amount <= -100) return next(createError(400, "A percentage decrease must be less than 100%"));
    if (mode === "set" && amount < 0) return next(createError(400, "Price must be 0 or more"));

    // One atomic update over the units that are still available at that moment (a sold or reserved unit is never
    // touched). The $expr skips units whose price would not change, so `updated` is exact and nothing is rewritten.
    const current = { $ifNull: ["$askingPrice", 0] };
    const raw = mode === "percent" ? { $multiply: [current, 1 + amount / 100] } : mode === "amount" ? { $add: [current, amount] } : { $literal: amount };
    const newPrice = { $max: [0, { $round: [raw, 2] }] };
    const filter = { business, project: project._id, status: "available", $expr: { $ne: [current, newPrice] } };
    if (block) filter.block = String(block);
    // the units' prices before and after, so each unit's own price history shows this change
    const before = await SaleListing.find(filter).select("_id listingNumber askingPrice").lean();
    const result = await SaleListing.updateMany(filter, [{ $set: { askingPrice: newPrice, updatedBy: { $literal: currentUserId(req) } } }]);
    const updated = result.modifiedCount;
    if (updated > 0 && before.length) {
      const after = new Map((await SaleListing.find({ business, _id: { $in: before.map((u) => u._id) } }).select("askingPrice").lean())
        .map((u) => [String(u._id), u.askingPrice]));
      await logAuditEvents({
        req, company: business, category: "propertySale",
        entries: before.filter((u) => after.has(String(u._id)) && after.get(String(u._id)) !== u.askingPrice).map((u) => ({
          action: "propertySale.listings.update_price",
          targetType: "SaleListing", targetId: u._id, targetName: u.listingNumber,
          message: `Changed standard selling price for ${u.listingNumber} (bulk reprice of ${project.name})`,
          changes: [{ field: "askingPrice", from: u.askingPrice, to: after.get(String(u._id)) }],
          metadata: { bulk: true, mode, value: amount },
        })),
      });
    }

    // updateMany bypasses Mongoose hooks/middleware entirely, so this is logged explicitly here —
    // one summary event per batch (not one per listing) to keep the audit trail readable.
    if (updated > 0) {
      await logAuditEvent({
        req, company: business,
        action: "propertySale.listings.bulk_reprice",
        category: "propertySale",
        severity: "important",
        targetType: "SaleProject",
        targetId: project._id,
        targetName: project.name,
        message: `Bulk repriced ${updated} unit(s) in ${project.name} (${mode} ${amount}${block ? `, block ${block}` : ""})`,
        metadata: { mode, value: amount, block: block || null, updated },
      });
    }

    res.status(200).json({ updated });
  } catch (err) {
    next(err);
  }
};

// Copy the project's location details onto its unsold units (after the project details were edited)
export const applyProjectDetails = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const project = await findProject(business, req.params.id);
    if (!project) return next(createError(404, "Project not found"));
    const result = await SaleListing.updateMany(
      { business, project: project._id, status: { $in: ["available", "withdrawn"] } },
      { $set: { location: project.location, town: project.town, county: project.county, country: project.country, currency: project.currency, updatedBy: currentUserId(req) } }
    );
    res.status(200).json({ updated: result.modifiedCount });
  } catch (err) {
    next(err);
  }
};
