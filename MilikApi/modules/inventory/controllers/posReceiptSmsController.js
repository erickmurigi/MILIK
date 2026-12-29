// Text a receipt to the customer — instead of, or as well as, printing one.
import mongoose from "mongoose";
import POSSale from "../models/POSSale.js";
import Company from "../../../models/Company.js";
import { createError } from "../../../utils/error.js";
import { resolvePhone } from "../../../utils/phone.js";
import { sendAdHocSms } from "../../../services/communicationService.js";
import { resolveActiveBusinessId } from "../services/inventoryScope.js";

const money = (n) => Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PAY = { cash: "Cash", mpesa: "M-Pesa", card: "Card", credit: "Credit" };

// One SMS (≈160 chars when it can): shop, receipt no., total, how it was paid, item count.
export const receiptSmsText = (sale, companyName) => {
  const paid = [...new Set((sale.payments || []).filter((p) => p.amount > 0).map((p) => PAY[p.method] || p.method))].join(" + ");
  const items = (sale.lines || []).reduce((s, l) => s + Number(l.qty || 0), 0);
  const when = new Date(sale.createdAt || Date.now()).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  return [
    `${companyName || "Receipt"}: receipt ${sale.receiptNumber}, ${when}.`,
    `${items} item${items === 1 ? "" : "s"}, total KES ${money(sale.grandTotal)}${paid ? ` paid by ${paid}` : ""}.`,
    sale.change > 0 ? `Change KES ${money(sale.change)}.` : "",
    "Thank you!",
  ].filter(Boolean).join(" ");
};

export const smsReceipt = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(String(req.params.id || ""))) throw createError(400, "Sale not found");
    const sale = await POSSale.findOne({ _id: req.params.id, business }).lean();
    if (!sale) throw createError(404, "Sale not found");
    if (sale.status !== "completed") throw createError(400, "A voided sale has no receipt to send");

    const { value: phone, error } = resolvePhone(req.body?.phone || sale.customerPhone || "");
    if (error || !phone) throw createError(400, error || "Enter the customer's phone number");

    const company = await Company.findById(business).select("companyName name").lean();
    const result = await sendAdHocSms({
      businessId: business,
      phone,
      body: receiptSmsText(sale, company?.companyName || company?.name),
      templateKey: "pos_receipt",
      recipientName: sale.customerName || "",
      contextType: "pos_sale",
      recordId: sale._id,
    });
    if (!result) throw createError(400, "The SMS could not be sent — check that SMS is set up in Settings → Communication");

    const sentAt = new Date();
    await POSSale.updateOne(
      { _id: sale._id, business },
      { $set: { smsSentAt: sentAt, smsSentTo: phone, ...(sale.customerPhone ? {} : { customerPhone: phone }) } }
    );
    res.json({ success: true, data: { sentAt, phone } });
  } catch (err) { next(err); }
};
