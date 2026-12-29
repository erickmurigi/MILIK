import mongoose from "mongoose";
import { auditSale, auditMoney } from "../services/saleAudit.js";
import { createError } from "../../../utils/error.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleLead from "../models/SaleLead.js";
import SaleOffer from "../models/SaleOffer.js";
import SaleAgent from "../models/SaleAgent.js";
import Company from "../../../models/Company.js";
import { currentUserId, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import { sendAdHocSms, sendAdHocEmail } from "../../../services/communicationService.js";
import { deleteDocumentFile } from "../middleware/buyerDocumentUpload.js";
import { ownAdvocateBuyerIds } from "../middleware/advocateScope.js";
import { ownBuyerFilter } from "../middleware/agentScope.js";
import { andInto, wordsSearchFilter } from "../services/saleSearch.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { findPhoneDuplicate, duplicatePhoneResponse } from "../services/duplicatePhone.js";
import { cleanPartyFields } from "../services/partyFields.js";
import SaleProject from "../models/SaleProject.js";

const fillPlaceholders = (text, vars) =>
  String(text || "").replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => vars[k] ?? `{${k}}`);

// Every buyer lookup goes through this: the caller's company, plus the advocate scope (only buyers on the
// advocate's own deals) and the agent scope (only the sales agent's own customers — agentScope.ownBuyerFilter).
// A buyer outside the scope behaves exactly like one that doesn't exist (404), so ids can't be probed.
export const scopedBuyerFilter = async (req, business, base = {}) => {
  const filter = { business, ...base };
  if (req.saleAdvocateId) andInto(filter, { _id: { $in: await ownAdvocateBuyerIds(req, business) } });
  if (req.saleAgentId) andInto(filter, await ownBuyerFilter(req, business));
  return filter;
};

// Fields a client may write. KYC files have their own upload/remove endpoints; numbering and audit fields are
// server-owned; assignedAgent is handled separately below.
const BUYER_FIELDS = [
  "fullName", "idNumber", "kraPin", "phone", "email", "address", "nationality", "source", "kycStatus", "kycDocuments", "notes",
  "nextOfKin", "customerType", "interestedProject", "preferredUnitType", "purchaseRequirements",
];
const pickBuyerFields = (body = {}) => Object.fromEntries(Object.entries(body).filter(([k]) => BUYER_FIELDS.includes(k)));

// Picks the writable fields and checks them: KRA PIN format, next of kin shape, and that the project the
// buyer is interested in belongs to this company. Returns { fields } or { error }.
const cleanBuyerBody = async (business, body = {}) => {
  const fields = pickBuyerFields(body);
  const err = cleanPartyFields(fields);
  if (err) return { error: err };
  for (const k of ["customerType", "preferredUnitType"]) if (k in fields) fields[k] = String(fields[k] ?? "").trim().slice(0, 80);
  if ("purchaseRequirements" in fields) fields.purchaseRequirements = String(fields.purchaseRequirements ?? "").trim().slice(0, 2000);
  if ("interestedProject" in fields) {
    const raw = fields.interestedProject;
    const pid = (raw && typeof raw === "object" ? raw._id : raw) || null; // a populated project sent back is fine
    if (pid) {
      if (!mongoose.Types.ObjectId.isValid(String(pid))) return { error: "Choose a valid project" };
      if (!(await SaleProject.exists({ _id: pid, business }))) return { error: "That project doesn't belong to this company" };
    }
    fields.interestedProject = pid;
  }
  return { fields };
};

const assertAgentInBusiness = async (business, agentId) => {
  if (!agentId) return null;
  if (!mongoose.Types.ObjectId.isValid(String(agentId))) return "Choose a valid sales agent";
  const ok = await SaleAgent.exists({ _id: agentId, business });
  return ok ? null : "That sales agent doesn't belong to this company";
};

export const listBuyers = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { search = "", source = "", kycStatus = "", customerType = "", assignedAgent = "", page = 1, limit = 50 } = req.query;
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);
    const base = {};
    if (source) base.source = source;
    if (kycStatus) base.kycStatus = kycStatus;
    if (customerType) base.customerType = customerType;
    // "none" lists customers nobody owns yet, so a manager can work through and assign them
    if (assignedAgent === "none") base.assignedAgent = null;
    else if (assignedAgent && mongoose.Types.ObjectId.isValid(String(assignedAgent))) base.assignedAgent = assignedAgent;
    andInto(base, wordsSearchFilter(search, ["fullName", "buyerNumber", "email", "idNumber", "phone"], { phoneFields: ["phone"] }));
    const filter = await scopedBuyerFilter(req, business, base);
    const [buyers, total] = await Promise.all([
      SaleBuyer.find(filter).sort({ createdAt: -1 }).skip((pageNum - 1) * limitNum).limit(limitNum)
        .populate("assignedAgent", "fullName agentNumber").lean(),
      SaleBuyer.countDocuments(filter),
    ]);
    res.status(200).json({ data: buyers, total, page: pageNum, pages: Math.ceil(total / limitNum) || 1 });
  } catch (err) {
    next(err);
  }
};

export const getBuyer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const buyer = await SaleBuyer.findOne(await scopedBuyerFilter(req, business, { _id: req.params.id }))
      .populate("assignedAgent", "fullName agentNumber")
      .populate("interestedProject", "name projectNumber").lean();
    if (!buyer) return next(createError(404, "Buyer not found"));
    res.status(200).json(buyer);
  } catch (err) {
    next(err);
  }
};

export const createBuyer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    // A sales agent's new buyer is always their own; a manager may assign anyone (or leave it unassigned).
    const assignedAgent = req.saleAgentId || req.body?.assignedAgent || null;
    const agentErr = await assertAgentInBusiness(business, assignedAgent);
    if (agentErr) return next(createError(400, agentErr));
    const cleaned = await cleanBuyerBody(business, req.body);
    if (cleaned.error) return next(createError(400, cleaned.error));
    const duplicate = await findPhoneDuplicate({ business, phone: req.body?.phone });
    if (duplicate && req.body?.allowDuplicate !== true) return res.status(409).json(duplicatePhoneResponse(req, duplicate));
    const buyerNumber = await generateSequentialNumber(SaleBuyer, business, "BYR");
    const buyer = await SaleBuyer.create({
      ...cleaned.fields,
      assignedAgent,
      business,
      buyerNumber,
      createdBy: userId,
      updatedBy: userId,
    });
    if (duplicate) {
      logAuditEvent({
        req, company: business, action: "propertySale.buyers.duplicate_saved", category: "propertySale", severity: "important",
        targetType: "SaleBuyer", targetId: buyer._id, targetName: buyer.buyerNumber,
        message: `Buyer ${buyer.buyerNumber} saved with the same phone as ${duplicate.kind} ${duplicate.number}`,
      });
    }
    auditSale(req, business, { action: "buyers.create", targetType: "SaleBuyer", target: buyer, label: buyer.buyerNumber, message: `Added customer ${buyer.buyerNumber} · ${buyer.fullName}` });
    // Same shape as list/get/update (agent populated), so the client never handles two shapes
    res.status(201).json(await SaleBuyer.findById(buyer._id).populate("assignedAgent", "fullName agentNumber").lean());
  } catch (err) {
    next(err);
  }
};

export const updateBuyer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const cleaned = await cleanBuyerBody(business, req.body);
    if (cleaned.error) return next(createError(400, cleaned.error));
    const updates = cleaned.fields;
    const current = await SaleBuyer.findOne(await scopedBuyerFilter(req, business, { _id: req.params.id }))
      .select("_id buyerNumber fullName assignedAgent").lean();
    if (!current) return next(createError(404, "Buyer not found"));

    // Changing who owns a customer: managers only (a scoped sales agent can't hand customers around or
    // take them), with a reason whenever a customer moves from one agent to another — it goes on the audit log.
    let reassignment = null;
    if ("assignedAgent" in (req.body || {})) {
      const to = req.body.assignedAgent || null;
      const from = current.assignedAgent || null;
      if (String(to || "") !== String(from || "")) {
        if (req.saleAgentId) return next(createError(403, "Only a sales manager can change a customer's sales agent"));
        const agentErr = await assertAgentInBusiness(business, to);
        if (agentErr) return next(createError(400, agentErr));
        const reason = String(req.body.assignmentReason || "").trim();
        if (from && !reason) return next(createError(400, "Give a reason for moving this customer to another sales agent"));
        updates.assignedAgent = to;
        reassignment = { from, to, reason };
      }
    }

    const buyer = await SaleBuyer.findOneAndUpdate(
      { _id: current._id, business },
      { ...updates, updatedBy: userId },
      { new: true, runValidators: true }
    ).populate("assignedAgent", "fullName agentNumber").lean();
    if (!buyer) return next(createError(404, "Buyer not found"));

    if (reassignment) {
      const names = await SaleAgent.find({ _id: { $in: [reassignment.from, reassignment.to].filter(Boolean) } }).select("fullName").lean();
      const nameOf = (id) => names.find((a) => String(a._id) === String(id))?.fullName || "Unassigned";
      await logAuditEvent({
        req, company: business, action: "propertySale.buyers.reassign", category: "propertySale",
        targetType: "SaleBuyer", targetId: buyer._id, targetName: buyer.buyerNumber,
        message: `Moved customer ${buyer.fullName} from ${nameOf(reassignment.from)} to ${nameOf(reassignment.to)}${reassignment.reason ? ` — ${reassignment.reason}` : ""}`,
        changes: [{ field: "assignedAgent", from: reassignment.from ? String(reassignment.from) : null, to: reassignment.to ? String(reassignment.to) : null }],
        metadata: { reason: reassignment.reason },
      });
    }
    res.status(200).json(buyer);
  } catch (err) {
    next(err);
  }
};

// Bulk assign (managers only — the route blocks own-records-only agents): give the selected customers to one
// sales agent, or unassign them. A reason is required whenever a customer already owned by a different agent
// moves; every moved customer gets its own audit entry, so each buyer's ownership history stays complete.
export const assignBuyers = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))]
      .filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (!ids.length) return next(createError(400, "Select at least one customer"));
    if (ids.length > 500) return next(createError(400, "Assign at most 500 customers at a time"));
    const to = req.body?.assignedAgent || null;
    const agentErr = await assertAgentInBusiness(business, to);
    if (agentErr) return next(createError(400, agentErr));
    const reason = String(req.body?.reason || "").trim();

    const buyers = await SaleBuyer.find({ _id: { $in: ids }, business }).select("_id buyerNumber fullName assignedAgent").lean();
    const moving = buyers.filter((b) => String(b.assignedAgent || "") !== String(to || ""));
    if (moving.some((b) => b.assignedAgent) && !reason) {
      return next(createError(400, "Some of these customers already belong to another sales agent — give a reason for moving them"));
    }
    if (moving.length) {
      await SaleBuyer.updateMany({ _id: { $in: moving.map((b) => b._id) }, business }, { $set: { assignedAgent: to, updatedBy: userId } });
      const agentIds = [...new Set([to, ...moving.map((b) => b.assignedAgent)].filter(Boolean).map(String))];
      const names = new Map((await SaleAgent.find({ _id: { $in: agentIds } }).select("fullName").lean()).map((a) => [String(a._id), a.fullName]));
      const nameOf = (id) => (id ? names.get(String(id)) || "Unknown agent" : "Unassigned");
      await Promise.all(moving.map((b) => logAuditEvent({
        req, company: business, action: "propertySale.buyers.reassign", category: "propertySale",
        targetType: "SaleBuyer", targetId: b._id, targetName: b.buyerNumber,
        message: `Moved customer ${b.fullName} from ${nameOf(b.assignedAgent)} to ${nameOf(to)}${reason ? ` — ${reason}` : ""} (bulk assign)`,
        changes: [{ field: "assignedAgent", from: b.assignedAgent ? String(b.assignedAgent) : null, to: to ? String(to) : null }],
        metadata: { reason, bulk: true },
      })));
    }
    res.status(200).json({ updated: moving.length, unchanged: buyers.length - moving.length, notFound: ids.length - buyers.length });
  } catch (err) {
    next(err);
  }
};

export const deleteBuyer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const buyer = await SaleBuyer.findOne(await scopedBuyerFilter(req, business, { _id: req.params.id }));
    if (!buyer) return next(createError(404, "Buyer not found"));

    const [deals, offers] = await Promise.all([
      SaleDeal.countDocuments({ business, buyer: buyer._id }),
      SaleOffer.countDocuments({ business, buyer: buyer._id }),
    ]);
    if (deals > 0 || offers > 0) {
      return next(createError(400, `Cannot delete buyer with existing records (${deals} deals, ${offers} offers)`));
    }

    await buyer.deleteOne();

    // Unlink the parent lead so it re-enters the pipeline
    await SaleLead.updateOne(
      { business, convertedBuyer: buyer._id },
      { $set: { convertedBuyer: null, convertedAt: null, status: "negotiating" } }
    );

    auditSale(req, business, { action: "buyers.delete", targetType: "SaleBuyer", target: buyer, label: buyer.buyerNumber, message: `Deleted customer ${buyer.buyerNumber} · ${buyer.fullName}` });
    res.status(200).json({ message: "Buyer deleted" });
  } catch (err) {
    next(err);
  }
};

export const sendBuyerSms = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const buyer = await SaleBuyer.findOne(await scopedBuyerFilter(req, business, { _id: req.params.id })).lean();
    if (!buyer) return next(createError(404, "Buyer not found"));
    const phone = String(req.body.phone || buyer.phone || "").trim();
    const body  = String(req.body.body || "").trim();
    if (!phone) return next(createError(400, "Buyer has no phone number"));
    if (!body)  return next(createError(400, "Message body is required"));
    await sendAdHocSms({ businessId: business, phone, body, templateKey: "sale_buyer_manual" });
    res.json({ success: true, message: "SMS sent" });
  } catch (err) {
    next(err);
  }
};

export const sendBuyerEmail = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const [buyer, company] = await Promise.all([
      SaleBuyer.findOne(await scopedBuyerFilter(req, business, { _id: req.params.id })).lean(),
      Company.findById(business).select("companyName name phoneNo email").lean(),
    ]);
    if (!buyer) return next(createError(404, "Buyer not found"));
    const to      = String(req.body.to      || buyer.email || "").trim();
    const subject = String(req.body.subject || "").trim();
    const body    = String(req.body.body    || "").trim();
    if (!to)      return next(createError(400, "Buyer has no email address"));
    if (!subject) return next(createError(400, "Email subject is required"));
    if (!body)    return next(createError(400, "Email body is required"));
    const fmtDate = (d) => d ? new Date(d).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" }) : "";
    const vars = {
      buyerName:        buyer.fullName    || "Buyer",
      buyerNumber:      buyer.buyerNumber || "",
      phone:            buyer.phone       || "",
      email:            buyer.email       || "",
      idNumber:         buyer.idNumber    || "",
      kycStatus:        buyer.kycStatus   || "",
      source:           buyer.source      || "",
      registrationDate: fmtDate(buyer.createdAt),
      companyName:      company?.companyName || company?.name || "",
      companyPhone:     company?.phoneNo  || "",
      companyEmail:     company?.email    || "",
    };
    await sendAdHocEmail({ businessId: business, to, subject: fillPlaceholders(subject, vars), bodyText: fillPlaceholders(body, vars) });
    res.json({ success: true, message: "Email sent" });
  } catch (err) {
    next(err);
  }
};

// ─── KYC document upload (real files, unlike the legacy free-text kycDocuments labels) ──────────────

export const uploadBuyerDocuments = async (req, res, next) => {
  let attached = false;
  const discardUploads = () => req.files?.forEach((f) => deleteDocumentFile(f.filename));
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    if (!req.files?.length) return next(createError(400, "No valid documents uploaded"));
    const buyer = await SaleBuyer.findOne(await scopedBuyerFilter(req, business, { _id: req.params.id }));
    if (!buyer) {
      discardUploads();
      return next(createError(404, "Buyer not found"));
    }
    const newFiles = req.files.map((f) => ({
      url: `/uploads/sale-buyers/${f.filename}`,
      name: f.originalname,
      size: f.size,
      uploadedAt: new Date(),
    }));
    buyer.kycFiles.push(...newFiles);
    buyer.updatedBy = userId;
    await buyer.save();
    attached = true;
    res.status(200).json({ documents: buyer.kycFiles });
  } catch (err) {
    if (!attached) discardUploads();
    next(err);
  }
};

export const removeBuyerDocument = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { url } = req.body;
    if (!url) return next(createError(400, "Document URL required"));
    const buyer = await SaleBuyer.findOne(await scopedBuyerFilter(req, business, { _id: req.params.id }));
    if (!buyer) return next(createError(404, "Buyer not found"));
    const before = buyer.kycFiles.length;
    buyer.kycFiles = buyer.kycFiles.filter((f) => f.url !== url);
    if (buyer.kycFiles.length === before) return next(createError(404, "Document not found on this buyer"));
    buyer.updatedBy = userId;
    await buyer.save();
    deleteDocumentFile(url);
    res.status(200).json({ documents: buyer.kycFiles });
  } catch (err) {
    next(err);
  }
};
