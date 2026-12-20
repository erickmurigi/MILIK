import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  approveListingPrice, createListing, deleteListing, getListing, listListings,
  removeListingImage, updateListing, updateListingStatus, uploadListingImages,
} from "../controllers/listingsController.js";
import { bulkImportListings } from "../controllers/bulkImportController.js";
import { listingImageUpload } from "../middleware/listingImageUpload.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { attachAgentScope, blockScopedAgent } from "../middleware/agentScope.js";
import SaleListing from "../models/SaleListing.js";
import { resolveActiveBusinessId } from "../services/businessScope.js";
import { createError } from "../../../utils/error.js";
import { getListingPriceHistory } from "../controllers/recordHistoryController.js";

const router = express.Router();

// Inventory is shared: every sales agent sees every unit, because matching a customer to any available unit is
// the job (offers, deals and money on a unit stay scoped elsewhere). Changing inventory is not shared: an
// own-records-only sales agent may only change a standalone listing assigned to them (a resale mandate they
// brought in) — never a developer project's units, prices, price approvals or bulk imports.
const ownListingOnly = async (req, _res, next) => {
  if (!req.saleAgentId) return next();
  try {
    const listing = await SaleListing.findOne({ _id: req.params.id, business: resolveActiveBusinessId(req) }).select("assignedAgent project").lean();
    if (!listing) return next(createError(404, "Listing not found"));
    if (listing.project) return next(createError(403, "Project units are managed by the sales manager — ask them to change this unit"));
    if (String(listing.assignedAgent || "") !== String(req.saleAgentId)) return next(createError(403, "You can only change listings assigned to you"));
    return next();
  } catch (err) { return next(err); }
};
const noScopedAgent = blockScopedAgent("Sales agents can't do this to listings — ask a sales manager");

router.use(verifyUser, requireCompanyModule("propertySale"), attachAgentScope, attachAdvocateScope);
router.get("/",    requireCompanyPermission("sale-listings", "view",   "propertySale"), listListings);
router.get("/:id/price-history", requireCompanyPermission("sale-listings", "view", "propertySale"), getListingPriceHistory);
router.get("/:id", requireCompanyPermission("sale-listings", "view",   "propertySale"), getListing);
router.post("/",      requireCompanyPermission("sale-listings", "create", "propertySale"), createListing);
router.post("/bulk", requireCompanyPermission("sale-listings", "create", "propertySale"), noScopedAgent, bulkImportListings);
router.put("/:id", requireCompanyPermission("sale-listings", "update", "propertySale"), ownListingOnly, updateListing);
router.patch("/:id/status", requireCompanyPermission("sale-listings", "update", "propertySale"), ownListingOnly, updateListingStatus);
// No self-approval of a discounted price — approving is a manager's job even for an agent's own listing
router.patch("/:id/approve-price", requireCompanyPermission("sale-listings", "approve", "propertySale"), noScopedAgent, approveListingPrice);
router.delete("/:id",       requireCompanyPermission("sale-listings", "update", "propertySale"), ownListingOnly, deleteListing);

router.post(
  "/:id/images",
  requireCompanyPermission("sale-listings", "update", "propertySale"),
  ownListingOnly,
  (req, res, next) => listingImageUpload(req, res, (err) => err ? next(createError(400, err.message || "Upload failed")) : next()),
  uploadListingImages
);
router.delete("/:id/images", requireCompanyPermission("sale-listings", "update", "propertySale"), ownListingOnly, removeListingImage);

export default router;
