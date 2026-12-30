import InvProduct from "../models/InvProduct.js";
import { getProductTotals } from "./stockLedger.js";
import Company from "../../../models/Company.js";
import { sendPushToUsers, resolveUsersWithModuleAccess } from "../../../utils/pushNotify.js";

// Daily digest per company — repeats every day an item stays at/below its reorder level
// (that's the point: a still-low item should keep nagging until it's restocked), one
// notification per company rather than one per product.
export const processLowStockPushDigest = async () => {
  // only companies that set a reorder level on something (one indexed distinct) instead of every company
  const LOW_RULE = { active: true, trackStock: true, reorderLevel: { $gt: 0 } };
  const withReorder = await InvProduct.distinct("business", LOW_RULE);
  if (!withReorder.length) return 0;
  const companies = await Company.find({ _id: { $in: withReorder } }).select("_id").lean();
  let notified = 0;

  for (const { _id: businessId } of companies) {
    try {
      // Only companies that actually set reorder levels — and the same rule as the Low Stock page.
      const products = await InvProduct.find({
        business: businessId,
        active: true,
        trackStock: true,
        reorderLevel: { $gt: 0 },
      }).select("name reorderLevel").lean();
      if (!products.length) continue;

      const totals = await getProductTotals(businessId, { productIds: products.map((p) => String(p._id)) });
      const lowItems = products.filter((p) => (totals.get(String(p._id)) ?? 0) <= p.reorderLevel);
      if (!lowItems.length) continue;

      const userIds = await resolveUsersWithModuleAccess(businessId, "inventory");
      if (!userIds.length) continue;

      const body = lowItems.length === 1
        ? `${lowItems[0].name} is at or below its reorder level`
        : `${lowItems.length} products are at or below their reorder level`;

      await sendPushToUsers(userIds, {
        title: "Low stock alert",
        body,
        data: { type: "low_stock", count: lowItems.length },
      });
      notified += lowItems.length;
    } catch (err) {
      console.error(`[LowStockPush] Error for company ${businessId}:`, err?.message);
    }
  }

  return notified;
};
