import mongoose from "mongoose";
import POSSale from "../models/POSSale.js";
import POSSession from "../models/POSSession.js";
import POSReturn from "../models/POSReturn.js";
import InvPurchaseOrder from "../models/InvPurchaseOrder.js";
import InvStockTransfer from "../models/InvStockTransfer.js";
import InvProduct from "../models/InvProduct.js";
import InvStockLevel from "../models/InvStockLevel.js";
import { resolveActiveBusinessId, dayStart, dayEnd } from "../services/inventoryScope.js";
import { ensureBusinessSeeded } from "../services/stockLedger.js";
import { expiringSummary } from "./batchesController.js";
import { marginSettings, marginCounts } from "../services/margins.js";
import { todayStartEAT } from "./posSessionController.js";
import { fillActor, SALE_ACTORS } from "../services/posActor.js";

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ymd = (d) => new Date(d.getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10); // EAT calendar day

// Stock value, low and out-of-stock counts over the tracked, active products. Starts from the running
// stock rows (summed per product, then one _id lookup each) instead of running a sub-pipeline for every
// product in the catalogue. A product with no stock rows holds 0: it adds no value and is never "low",
// so "out" = products with a reorder level − those of them with stock above zero. Same figures as before.
async function stockFigures(biz) {
  const tracked = { trackStock: { $ne: false }, active: { $ne: false } };
  const [[row], withReorder] = await Promise.all([
    InvStockLevel.aggregate([
      { $match: { business: biz } },
      { $group: { _id: "$product", onHand: { $sum: "$qty" } } },
      { $lookup: { from: InvProduct.collection.name, localField: "_id", foreignField: "_id", as: "p" } },
      { $unwind: "$p" },
      { $match: { "p.business": biz, "p.trackStock": { $ne: false }, "p.active": { $ne: false } } },
      { $group: {
        _id: null,
        value: { $sum: { $multiply: [{ $max: ["$onHand", 0] }, { $ifNull: ["$p.costPrice", 0] }] } },
        low: { $sum: { $cond: [{ $and: [{ $gt: ["$p.reorderLevel", 0] }, { $gt: ["$onHand", 0] }, { $lte: ["$onHand", "$p.reorderLevel"] }] }, 1, 0] } },
        inStockWithReorder: { $sum: { $cond: [{ $and: [{ $gt: ["$p.reorderLevel", 0] }, { $gt: ["$onHand", 0] }] }, 1, 0] } },
      } },
    ]),
    InvProduct.countDocuments({ business: biz, ...tracked, reorderLevel: { $gt: 0 } }),
  ]);
  return [{ value: row?.value || 0, low: row?.low || 0, out: Math.max(0, withReorder - (row?.inStockWithReorder || 0)) }];
}

// One request for the Inventory dashboard: the day's takings and gross profit, payment mix, top
// sellers, a 7-day trend, and correct counts (the page used to count the first 100 POs/transfers).
export const getDashboard = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const biz = new mongoose.Types.ObjectId(String(business));
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || "")) ? String(req.query.date) : ymd(new Date());
    const start = dayStart(day);
    const end = dayEnd(day);
    const weekStart = new Date(start.getTime() - 6 * 24 * 3600 * 1000);
    await ensureBusinessSeeded(business);
    const expiringP = expiringSummary(business, 30).catch(() => ({ count: 0, value: 0, expired: 0 })); // batch-tracked stock expired / expiring within 30 days
    // products selling below cost / under the company's target margin (Products → Margin filter)
    // shifts still open from an earlier day: nobody closed the till
    const leftOpenP = POSSession.countDocuments({ business: biz, status: "open", openedAt: { $lt: todayStartEAT() } }).catch(() => 0);
    const marginsP = marginSettings(business).then((s) => marginCounts(InvProduct, { business: biz }, s)).catch(() => ({ belowCost: 0, low: 0, target: 0 }));

    const completedToday = { business: biz, status: "completed", createdAt: { $gte: start, $lt: end } };
    const [
      [daySum], payments, top, trend, voids, openSessions, poCounts, inTransit, stock, recent, [dayReturns], [transit],
    ] = await Promise.all([
      POSSale.aggregate([
        { $match: completedToday },
        { $unwind: "$lines" },
        { $group: {
          _id: "$_id",
          grandTotal: { $first: "$grandTotal" }, totalVat: { $first: "$totalVat" }, totalDiscount: { $first: "$totalDiscount" },
          net: { $sum: "$lines.netAmount" }, cost: { $sum: { $multiply: ["$lines.costPrice", "$lines.qty"] } },
        } },
        { $group: {
          _id: null, count: { $sum: 1 }, grandTotal: { $sum: "$grandTotal" }, totalVat: { $sum: "$totalVat" },
          totalDiscount: { $sum: "$totalDiscount" }, net: { $sum: "$net" }, cost: { $sum: "$cost" },
        } },
      ]),
      POSSale.aggregate([
        { $match: completedToday },
        { $unwind: "$payments" },
        { $group: { _id: "$payments.method", total: { $sum: "$payments.amount" } } },
      ]),
      POSSale.aggregate([
        { $match: completedToday },
        { $unwind: "$lines" },
        { $group: { _id: "$lines.product", name: { $first: "$lines.productName" }, qty: { $sum: "$lines.qty" }, revenue: { $sum: "$lines.lineTotal" } } },
        { $sort: { revenue: -1 } },
        { $limit: 6 },
      ]),
      POSSale.aggregate([
        { $match: { business: biz, status: "completed", createdAt: { $gte: weekStart, $lt: end } } },
        { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "+03:00" } }, total: { $sum: "$grandTotal" }, count: { $sum: 1 } } },
      ]),
      POSSale.countDocuments({ business: biz, status: "voided", voidedAt: { $gte: start, $lt: end } }),
      POSSession.countDocuments({ business: biz, status: "open" }),
      InvPurchaseOrder.aggregate([
        { $match: { business: biz, status: { $in: ["draft", "sent", "partially_received"] } } },
        { $group: { _id: null, count: { $sum: 1 }, value: { $sum: { $ifNull: ["$totalAmount", 0] } } } },
      ]),
      InvStockTransfer.countDocuments({ business: biz, status: { $in: ["in_transit", "partially_received"] } }),
      stockFigures(biz),
      POSSale.find({ business: biz, createdAt: { $gte: start, $lt: end } })
        .select("receiptNumber createdAt customerName customerPhone grandTotal status payments.method location cashier cashierName")
        .populate("location", "name").populate("cashier", "name username surname otherNames")
        .sort({ createdAt: -1 }).limit(8).lean(),
      POSReturn.aggregate([
        { $match: { business: biz, createdAt: { $gte: start, $lt: end } } },
        { $group: { _id: null, count: { $sum: 1 }, refunded: { $sum: "$totalRefund" }, net: { $sum: "$totalNet" }, vat: { $sum: "$totalVat" }, cost: { $sum: "$totalCost" } } },
      ]),
      // stock on the road between locations, at the cost it left at
      InvStockTransfer.aggregate([
        { $match: { business: biz, status: { $in: ["in_transit", "partially_received"] } } },
        { $unwind: "$lines" },
        { $group: { _id: null, value: { $sum: { $multiply: [{ $max: [{ $subtract: ["$lines.qtyDispatched", { $ifNull: ["$lines.qtyReceived", 0] }] }, 0] }, { $ifNull: ["$lines.unitCost", 0] }] } } } },
      ]),
    ]);

    const [expiring, margins, leftOpenSessions] = await Promise.all([expiringP, marginsP, leftOpenP]);
    const trendMap = new Map(trend.map((t) => [t._id, t]));
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = ymd(new Date(weekStart.getTime() + i * 24 * 3600 * 1000 + 12 * 3600 * 1000));
      return { date: d, total: round2(trendMap.get(d)?.total), count: trendMap.get(d)?.count || 0 };
    });
    // returns taken back today come off the day's figures (what was refunded, and the cost of what went back on the shelf)
    const net = round2(Number(daySum?.net || 0) - Number(dayReturns?.net || 0));
    const cost = round2(Number(daySum?.cost || 0) - Number(dayReturns?.cost || 0));

    res.json({
      success: true,
      data: {
        date: day,
        sales: {
          count: daySum?.count || 0,
          takings: round2(Number(daySum?.grandTotal || 0) - Number(dayReturns?.refunded || 0)),
          grossTakings: round2(daySum?.grandTotal),
          refunds: round2(dayReturns?.refunded),
          refundCount: dayReturns?.count || 0,
          vat: round2(Number(daySum?.totalVat || 0) - Number(dayReturns?.vat || 0)),
          discount: round2(daySum?.totalDiscount),
          netSales: net,
          cost,
          grossProfit: round2(net - cost),
          margin: net > 0 ? round2(((net - cost) / net) * 100) : null,
          voids,
          byMethod: Object.fromEntries(payments.map((p) => [p._id, round2(p.total)])),
        },
        topProducts: top.map((t) => ({ product: t._id, name: t.name, qty: t.qty, revenue: round2(t.revenue) })),
        trend: days,
        counts: {
          openSessions,
          leftOpenSessions,
          openPurchaseOrders: poCounts[0]?.count || 0,
          openPurchaseValue: round2(poCounts[0]?.value),
          inTransit,
          lowStock: stock[0]?.low || 0,
          outOfStock: stock[0]?.out || 0,
        },
        stockValue: round2(stock[0]?.value),
        inTransitValue: round2(transit?.value),
        expiring,
        margins,
        recentSales: recent.map((s) => fillActor(s, SALE_ACTORS)),
      },
    });
  } catch (err) {
    next(err);
  }
};
