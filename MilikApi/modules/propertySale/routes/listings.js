import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import {
  approveListingPrice, createListing, deleteListing, getListing, listListings,
  removeListingImage, updateListing, updateListingStatus, uploadListingImages,
} from "../controllers/listingsController.js";
import { bulkImportListings } from "../controllers/bulkImportController.js";
import { listingImageUpload } from "../middleware/listingImageUpload.js";
import { attachAdvocateScope } from "../middleware/advocateScope.js";
import { createError } from "../../../utils/error.js";

const router = express.Router();

router.use(verifyUser, requireCompanyModule("propertySale"), attachAdvocateScope);
router.get("/",    requireCompanyPermission("sale-listings", "view",   "propertySale"), listListings);
router.get("/:id", requireCompanyPermission("sale-listings", "view",   "propertySale"), getListing);
router.post("/",      requireCompanyPermission("sale-listings", "create", "propertySale"), createListing);
router.post("/bulk", requireCompanyPermission("sale-listings", "create", "propertySale"), bulkImportListings);
router.put("/:id", requireCompanyPermission("sale-listings", "update", "propertySale"), updateListing);
router.patch("/:id/status", requireCompanyPermission("sale-listings", "update", "propertySale"), updateListingStatus);
router.patch("/:id/approve-price", requireCompanyPermission("sale-listings", "approve", "propertySale"), approveListingPrice);
router.delete("/:id",       requireCompanyPermission("sale-listings", "update", "propertySale"), deleteListing);

router.post(
  "/:id/images",
  requireCompanyPermission("sale-listings", "update", "propertySale"),
  (req, res, next) => listingImageUpload(req, res, (err) => err ? next(createError(400, err.message || "Upload failed")) : next()),
  uploadListingImages
);
router.delete("/:id/images", requireCompanyPermission("sale-listings", "update", "propertySale"), removeListingImage);

export default router;
