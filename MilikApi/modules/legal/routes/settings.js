import express from "express";
import { verifyUser, requireCompanyPermission } from "../../../controllers/verifyToken.js";
import { resolveBusinessIdOrThrow, currentUserId } from "../../../utils/requestContext.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { getLegalSettings, updateLegalSettings, withNumberPreview } from "../services/legalSettingsService.js";

const router = express.Router();
router.use(verifyUser);
const can = (action) => requireCompanyPermission("legalSettings", action, "legal");

router.get("/", can("view"), async (req, res, next) => {
  try {
    const settings = await getLegalSettings(resolveBusinessIdOrThrow(req));
    res.json({ success: true, data: withNumberPreview(settings) });
  } catch (error) {
    next(error);
  }
});

router.put("/", can("manage"), async (req, res, next) => {
  try {
    const business = resolveBusinessIdOrThrow(req);
    const settings = await updateLegalSettings(business, req.body || {}, currentUserId(req));
    logAuditEvent({
      req,
      company: business,
      action: "legal_settings_updated",
      category: "settings",
      targetType: "LegalSettings",
      targetId: settings?._id,
      targetName: "Legal settings",
      message: `Legal settings changed: ${Object.keys(req.body || {}).join(", ") || "nothing"}`,
    });
    res.json({ success: true, data: withNumberPreview(settings) });
  } catch (error) {
    next(error);
  }
});

export default router;
