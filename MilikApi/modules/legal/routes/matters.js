import express from "express";
import mongoose from "mongoose";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { resolveBusinessIdOrThrow, currentUserId } from "../../../utils/requestContext.js";
import { parsePagination } from "../../../utils/pagination.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { createError } from "../../../utils/error.js";
import User from "../../../models/User.js";
import {
  closeMatter, deleteMatter, getMatter, listMatters, moveFile, openMatter, reopenMatter, updateMatter,
} from "../services/legalMatterService.js";
import { userDisplayName } from "../services/legalUsers.js";

const router = express.Router();
router.use(verifyUser);
const can = (action) => requireCompanyPermission("legalMatters", action, "legal");

const validId = (req, _res, next) =>
  (mongoose.Types.ObjectId.isValid(req.params.id) ? next() : next(createError(400, "Invalid matter id")));

const audit = (req, business, action, matter, message) =>
  logAuditEvent({
    req, company: business, action, category: "legal", targetType: "LegalMatter",
    targetId: matter?._id, targetName: matter?.matterNumber || "", message,
  });

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res, resolveBusinessIdOrThrow(req), currentUserId(req));
  } catch (error) {
    next(error);
  }
};

// Staff list for advocate / team / file-holder pickers (the users screen itself needs user rights).
router.get("/people", can("view"), wrap(async (req, res, business) => {
  const users = await User.find({
    isActive: { $ne: false },
    $or: [{ company: business }, { "companyAssignments.company": business }],
  }).select("surname otherNames email profile").sort({ otherNames: 1, surname: 1 }).limit(500).lean();
  res.json({ success: true, data: users.map((u) => ({ _id: u._id, name: userDisplayName(u), profile: u.profile || "" })) });
}));

router.get("/", can("view"), wrap(async (req, res, business) => {
  const { page, limit } = parsePagination(req);
  res.json({ success: true, data: await listMatters({ business, query: req.query, page, limit }) });
}));

router.get("/:id", validId, can("view"), wrap(async (req, res, business) => {
  res.json({ success: true, data: await getMatter({ business, id: req.params.id }) });
}));

router.post("/", can("create"), wrap(async (req, res, business, userId) => {
  const matter = await openMatter({ business, body: req.body || {}, userId });
  audit(req, business, "legal_matter_opened", matter, `Matter ${matter.matterNumber} opened: ${matter.title}`);
  res.status(201).json({ success: true, data: await getMatter({ business, id: matter._id }) });
}));

router.put("/:id", validId, can("update"), wrap(async (req, res, business, userId) => {
  const matter = await updateMatter({ business, id: req.params.id, body: req.body || {}, userId });
  audit(req, business, "legal_matter_updated", matter, `Matter ${matter.matterNumber} updated: ${Object.keys(req.body || {}).join(", ")}`);
  res.json({ success: true, data: await getMatter({ business, id: matter._id }) });
}));

router.patch("/:id/file-location", validId, can("update"), wrap(async (req, res, business, userId) => {
  const matter = await moveFile({ business, id: req.params.id, place: req.body?.place, heldBy: req.body?.heldBy, userId });
  audit(req, business, "legal_matter_file_moved", matter, `File for ${matter.matterNumber} now at ${matter.fileLocation.place || "unspecified"}`);
  res.json({ success: true, data: await getMatter({ business, id: matter._id }) });
}));

router.post("/:id/close", validId, can("close"), wrap(async (req, res, business, userId) => {
  const matter = await closeMatter({ business, id: req.params.id, notes: req.body?.notes, userId });
  audit(req, business, "legal_matter_closed", matter, `Matter ${matter.matterNumber} closed`);
  res.json({ success: true, data: await getMatter({ business, id: matter._id }) });
}));

router.post("/:id/reopen", validId, can("close"), wrap(async (req, res, business, userId) => {
  const matter = await reopenMatter({ business, id: req.params.id, userId });
  audit(req, business, "legal_matter_reopened", matter, `Matter ${matter.matterNumber} reopened`);
  res.json({ success: true, data: await getMatter({ business, id: matter._id }) });
}));

router.delete("/:id", validId, can("delete"), wrap(async (req, res, business) => {
  const matter = await deleteMatter({ business, id: req.params.id });
  audit(req, business, "legal_matter_deleted", matter, `Matter ${matter.matterNumber} deleted (opened in error)`);
  res.json({ success: true });
}));

export default router;
