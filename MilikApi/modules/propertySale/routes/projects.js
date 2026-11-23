import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { attachAgentScope, blockScopedAgent, blockScopedAgentUnless, PROJECT_UNITS_RESOURCE } from "../middleware/agentScope.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { listingImageUpload } from "../middleware/listingImageUpload.js";
import { createError } from "../../../utils/error.js";
import {
  applyProjectDetails, assignUnits, createProject, deleteProject, detachUnit, generateUnits,
  getProject, listProjects, listProjectUnits, removeProjectImage, setProjectArchived, updateProject, updateUnitPrices,
  uploadProjectImages,
} from "../controllers/projectsController.js";
import { bulkImportProjects } from "../controllers/bulkImportController.js";

const router = express.Router();

// Projects are managed with the same permission as listings ("sale-listings"): whoever manages listings manages
// the projects and units they belong to. attachAgentScope only affects the money figures on GET /:id.
router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope, attachAdvocateScope);

// Project inventory (phases, units, prices) is managed by managers, never by an own-records-only sales
// agent — even one whose permission map allows listing writes. Agents still see every project and unit.
const noScopedAgent = blockScopedAgent("Project inventory is managed by the sales manager — ask them to make this change");
const view   = requireCompanyPermission("sale-listings", "view",   "propertySale");
const create = [requireCompanyPermission("sale-listings", "create", "propertySale"), noScopedAgent];
const update = [requireCompanyPermission("sale-listings", "update", "propertySale"), noScopedAgent];

router.get("/",    view,   listProjects);

router.post("/bulk", create, bulkImportProjects);
router.get("/:id", view,   getProject);
router.put("/:id", update, updateProject);
router.patch("/:id/archive", update, setProjectArchived);
router.delete("/:id", update, deleteProject);

// Photos: same upload pipeline and storage folder as listing photos
router.post(
  "/:id/images",
  update,
  (req, res, next) => listingImageUpload(req, res, (err) => (err ? next(createError(400, err.message || "Upload failed")) : next())),
  uploadProjectImages
);
router.delete("/:id/images", update, removeProjectImage);

router.get("/:id/units",                view,   listProjectUnits);
// Adding units is the exception a manager can hand an agent, right by right (Users -> Property Sales)
const agentMay = (action, label) =>
  blockScopedAgentUnless(PROJECT_UNITS_RESOURCE, action, `You don't have the right to ${label} — ask a sales manager`);
router.post("/", requireCompanyPermission("sale-listings", "create", "propertySale"), agentMay("createProject", "create projects"), createProject);
router.post("/:id/units/generate",
  requireCompanyPermission("sale-listings", "create", "propertySale"), agentMay("generate", "generate units"), generateUnits);
router.post("/:id/units/assign",
  requireCompanyPermission("sale-listings", "update", "propertySale"), agentMay("assign", "add existing listings to a project"), assignUnits);
router.patch("/:id/units/price",        update, updateUnitPrices);
router.post("/:id/units/apply-details", update, applyProjectDetails);
router.delete("/:id/units/:listingId",  update, detachUnit);

export default router;
