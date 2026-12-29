// KRA eTIMS on the till: the KRA details for a receipt (with its QR code) and "Resend to KRA".
import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { resolveActiveBusinessId, currentUserId } from "../services/inventoryScope.js";
import { posEtimsForReceipt, resendPosSaleEtims } from "../services/posEtims.js";

const saleIdOf = (req) => {
  const id = String(req.params.id || "");
  if (!mongoose.Types.ObjectId.isValid(id)) throw createError(400, "Invalid sale");
  return id;
};

export const getSaleEtims = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    res.json({ success: true, data: await posEtimsForReceipt({ business, saleId: saleIdOf(req) }) });
  } catch (err) { next(err); }
};

export const resendSaleEtims = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const sale = await resendPosSaleEtims({ business, saleId: saleIdOf(req), userId: currentUserId(req) });
    logAuditEvent({
      req, company: business,
      action: "inventory.pos.etims_resend",
      category: "inventory",
      targetType: "POSSale",
      targetId: sale._id,
      targetName: sale.receiptNumber,
      message: `Resent sale ${sale.receiptNumber} to KRA eTIMS: ${sale.etims?.status || "-"}`,
      metadata: { status: sale.etims?.status || "", voidStatus: sale.etimsVoid?.status || "", error: sale.etims?.error || "" },
    });
    const sent = sale.etims?.status === "sent" && (!sale.etimsVoid || sale.etimsVoid.status === "sent");
    res.json({ success: true, data: sale, message: sent ? "Sent to KRA" : `Not accepted yet: ${sale.etims?.error || sale.etimsVoid?.error || "KRA did not answer"}` });
  } catch (err) { next(err); }
};
