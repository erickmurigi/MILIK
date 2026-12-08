import express from "express";
import mongoose from "mongoose";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { resolveBusinessIdOrThrow, currentUserId } from "../../../utils/requestContext.js";
import { parsePagination } from "../../../utils/pagination.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { createError } from "../../../utils/error.js";
import { escapeRegex } from "../../../utils/escapeRegex.js";
import LegalConflictCheck, { CONFLICT_STATUSES } from "../models/LegalConflictCheck.js";
import { overrideConflictCheck, runConflictCheck } from "../services/conflictService.js";

const router = express.Router();
router.use(verifyUser);
const can = (action) => requireCompanyPermission("legalConflicts", action, "legal");
const USER_FIELDS = "surname otherNames email";

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res, resolveBusinessIdOrThrow(req), currentUserId(req));
  } catch (error) {
    next(error);
  }
};
const validId = (req, _res, next) =>
  (mongoose.Types.ObjectId.isValid(req.params.id) ? next() : next(createError(400, "Invalid conflict check id")));

const loadCheck = (business, id) =>
  LegalConflictCheck.findOne({ _id: id, business })
    .populate("searchedBy", USER_FIELDS)
    .populate("override.by", USER_FIELDS)
    .populate("matter", "matterNumber title")
    .lean();

router.get("/", can("view"), wrap(async (req, res, business) => {
  const { page, limit, skip } = parsePagination(req);
  const filter = { business };
  if (CONFLICT_STATUSES.includes(req.query.status)) filter.status = req.query.status;
  const search = String(req.query.search || "").trim().slice(0, 80);
  if (search) filter["terms.name"] = new RegExp(escapeRegex(search), "i");
  const [rows, total] = await Promise.all([
    LegalConflictCheck.find(filter)
      .select("terms.name terms.side status cleared override.at purpose reference matter searchedBy createdAt hits.kind")
      .sort({ createdAt: -1 }).skip(skip).limit(limit)
      .populate("searchedBy", USER_FIELDS)
      .populate("matter", "matterNumber title")
      .lean(),
    LegalConflictCheck.countDocuments(filter),
  ]);
  const data = rows.map(({ hits = [], ...row }) => ({
    ...row,
    conflictHits: hits.filter((h) => h.kind === "conflict").length,
    relatedHits: hits.filter((h) => h.kind === "related").length,
  }));
  res.json({ success: true, data: { rows: data, total, page, limit, pages: Math.max(Math.ceil(total / limit), 1) } });
}));

router.get("/:id", validId, can("view"), wrap(async (req, res, business) => {
  const check = await loadCheck(business, req.params.id);
  if (!check) throw createError(404, "Conflict check not found");
  res.json({ success: true, data: check });
}));

router.post("/", can("run"), wrap(async (req, res, business, userId) => {
  const check = await runConflictCheck({
    business, userId,
    terms: req.body?.terms,
    purpose: req.body?.purpose,
    reference: req.body?.reference,
    excludeMatter: mongoose.Types.ObjectId.isValid(req.body?.excludeMatter) ? req.body.excludeMatter : null,
  });
  logAuditEvent({
    req, company: business, action: "legal_conflict_check", category: "legal", targetType: "LegalConflictCheck",
    targetId: check._id, targetName: check.terms.map((t) => t.name).join(", ").slice(0, 120),
    message: `Conflict check (${check.status.replace(/_/g, " ")}): ${check.terms.map((t) => t.name).join(", ")}`,
  });
  res.status(201).json({ success: true, data: await loadCheck(business, check._id) });
}));

router.post("/:id/override", validId, can("override"), wrap(async (req, res, business, userId) => {
  const check = await overrideConflictCheck({ business, id: req.params.id, reason: req.body?.reason, userId });
  logAuditEvent({
    req, company: business, action: "legal_conflict_override", category: "legal", severity: "critical",
    targetType: "LegalConflictCheck", targetId: check._id, targetName: check.terms.map((t) => t.name).join(", ").slice(0, 120),
    message: `Conflict cleared by override: ${check.override.reason}`,
  });
  res.json({ success: true, data: await loadCheck(business, check._id) });
}));

export default router;
