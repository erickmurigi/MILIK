import express from "express";
import { verifyUser, requireCompanyModule, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { orTill } from "./tillAccess.js";
import {
  listLocations, getLocation, createLocation, updateLocation, deleteLocation,
} from "../controllers/locationsController.js";

const router = express.Router();
router.use(verifyUser, requireCompanyModule("inventory"));
const can = (action) => requireCompanyPermission("inv-locations", action, "inventory");
// Only view/manage are real, separately-grantable rights for this resource — create/update/delete
// are all part of the single "Create & manage locations" checkbox.

router.get("/",     orTill(can("view")), listLocations);
router.get("/:id",  can("view"), getLocation);
router.post("/",    can("manage"), createLocation);
router.put("/:id",  can("manage"), updateLocation);
router.delete("/:id", can("manage"), deleteLocation);

export default router;
