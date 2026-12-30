import InvPOSSettings from "../models/InvPOSSettings.js";
import { createError } from "../../../utils/error.js";
import { resolveActiveBusinessId } from "../services/inventoryScope.js";
import { posEtimsCompanyStatus, forgetPosEtimsSettings } from "../services/posEtims.js";

const ALLOWED_FIELDS = [
  "receiptHeader", "receiptFooter", "showVATBreakdown", "showCashierName",
  "showReceiptNumber", "autoReceiptPrint", "receiptPaper", "currency", "currencySymbol",
  "vatPIN", "kraETIMSEnabled", "decimalPlaces", "defaultMarkupPercent",
  "pricesIncludeVat", "maxDiscountPercent", "maxDiscountType", "maxDiscountAmount", "blindClose", "cashierPins", "requirePinPerSale", "pinIdleLockMinutes", "pinLength",
  "allowExpiredSale", "minMarginPercent",
];

export const getPOSSettings = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    let doc = await InvPOSSettings.findOne({ business }).lean();
    if (!doc) doc = (await InvPOSSettings.create({ business })).toObject();
    // Company KRA eTIMS (set in Contract Management → KRA eTIMS), shown read-only beside the till switch.
    res.json({ success: true, data: { ...doc, etimsCompany: await posEtimsCompanyStatus(business) } });
  } catch (err) { next(err); }
};

export const updatePOSSettings = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const update = {};
    for (const key of ALLOWED_FIELDS) {
      if (req.body[key] !== undefined) update[key] = req.body[key];
    }
    const doc = await InvPOSSettings.findOneAndUpdate(
      { business },
      { $set: update },
      { new: true, upsert: true, runValidators: true }
    );
    forgetPosEtimsSettings(business); // the till eTIMS switch takes effect at once
    res.json({ success: true, data: doc });
  } catch (err) { next(err); }
};
