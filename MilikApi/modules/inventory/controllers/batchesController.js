import mongoose from "mongoose";
import InvBatch from "../models/InvBatch.js";
import { resolveActiveBusinessId, escapeRegex } from "../services/inventoryScope.js";
import { startOfToday } from "../services/stockBatches.js";

// Batch stock (products with trackBatches on): the batches of one product, and the Expiring Stock list.
const DAY = 86400000;
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const round2 = (n) => Math.round(Number(n) * 100) / 100;

const productJoin = [
  { $lookup: { from: "invproducts", localField: "product", foreignField: "_id", as: "productDoc" } },
  { $unwind: "$productDoc" },
  { $match: { "productDoc.trackBatches": true } },
  { $lookup: { from: "invlocations", localField: "location", foreignField: "_id", as: "locationDoc" } },
  { $unwind: { path: "$locationDoc", preserveNullAndEmptyArrays: true } },
];
const rowShape = (today) => ({
  $project: {
    batchNumber: 1, expiryDate: 1, qtyOnHand: 1, receivedAt: 1,
    location: { _id: "$location", name: "$locationDoc.name" },
    product: {
      _id: "$product", name: "$productDoc.name", sku: "$productDoc.sku",
      unitOfMeasure: "$productDoc.unitOfMeasure", costPrice: { $ifNull: ["$productDoc.costPrice", 0] },
    },
    value: { $round: [{ $multiply: ["$qtyOnHand", { $ifNull: ["$productDoc.costPrice", 0] }] }, 2] },
    daysLeft: { $cond: [{ $ifNull: ["$expiryDate", false] }, { $floor: { $divide: [{ $subtract: ["$expiryDate", today] }, DAY] } }, null] },
  },
});

/** GET /stock-movements/batches?product=&location= — batches with stock (FEFO order). */
export const listBatches = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const match = { business: oid(business), qtyOnHand: { $ne: 0 } };
    if (isId(req.query.product)) match.product = oid(req.query.product);
    if (isId(req.query.location)) match.location = oid(req.query.location);
    const rows = await InvBatch.aggregate([
      { $match: match },
      ...productJoin,
      { $addFields: { _unbatched: { $cond: [{ $eq: ["$batchNumber", ""] }, 0, 1] }, _noExpiry: { $cond: [{ $ifNull: ["$expiryDate", false] }, 0, 1] } } },
      { $sort: { "locationDoc.name": 1, _unbatched: 1, _noExpiry: 1, expiryDate: 1, receivedAt: 1 } },
      { $limit: 500 },
      rowShape(startOfToday()),
    ]);
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
};

/**
 * GET /stock-movements/expiring?days=30|60|90|expired&location=&search=&page=&limit=
 * Batches with stock that are expired or expire within `days` (expired ones first), valued at cost.
 */
export const expiringBatches = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const today = startOfToday();
    const mode = String(req.query.days || "30").toLowerCase();
    const days = Math.min(Math.max(Number(mode) || 30, 1), 3650);
    const match = { business: oid(business), qtyOnHand: { $gt: 0 } };
    match.expiryDate = mode === "expired" ? { $ne: null, $lt: today } : { $ne: null, $lt: new Date(today.getTime() + (days + 1) * DAY) };
    if (isId(req.query.location)) match.location = oid(req.query.location);
    const term = String(req.query.search || "").trim();
    const searchMatch = term
      ? [{ $match: { $or: ["productDoc.name", "productDoc.sku", "productDoc.barcode", "batchNumber"].map((k) => ({ [k]: new RegExp(escapeRegex(term), "i") })) } }]
      : [];
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 1000);
    const page = Math.max(Number(req.query.page || 1), 1);

    const [out] = await InvBatch.aggregate([
      { $match: match },
      ...productJoin,
      { $match: { "productDoc.active": { $ne: false } } },
      ...searchMatch,
      { $facet: {
        rows: [{ $sort: { expiryDate: 1, "productDoc.name": 1, _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit }, rowShape(today)],
        summary: [{ $group: {
          _id: null,
          count: { $sum: 1 },
          qty: { $sum: "$qtyOnHand" },
          value: { $sum: { $multiply: ["$qtyOnHand", { $ifNull: ["$productDoc.costPrice", 0] }] } },
          expiredCount: { $sum: { $cond: [{ $lt: ["$expiryDate", today] }, 1, 0] } },
          expiredValue: { $sum: { $cond: [{ $lt: ["$expiryDate", today] }, { $multiply: ["$qtyOnHand", { $ifNull: ["$productDoc.costPrice", 0] }] }, 0] } },
        } }],
      } },
    ]);
    const s = out?.summary?.[0] || {};
    const total = s.count || 0;
    res.json({
      success: true,
      data: out?.rows || [],
      total, page, pages: Math.max(1, Math.ceil(total / limit)),
      summary: { count: total, qty: Math.round((s.qty || 0) * 1000) / 1000, value: round2(s.value || 0), expiredCount: s.expiredCount || 0, expiredValue: round2(s.expiredValue || 0) },
    });
  } catch (err) { next(err); }
};

/** Dashboard figure: batches with stock expired or expiring within 30 days. */
export const expiringSummary = async (business, days = 30) => {
  const today = startOfToday();
  const [s] = await InvBatch.aggregate([
    { $match: { business: oid(business), qtyOnHand: { $gt: 0 }, expiryDate: { $ne: null, $lt: new Date(today.getTime() + (days + 1) * DAY) } } },
    { $lookup: { from: "invproducts", localField: "product", foreignField: "_id", as: "productDoc" } },
    { $unwind: "$productDoc" },
    { $match: { "productDoc.trackBatches": true, "productDoc.active": { $ne: false } } },
    { $group: {
      _id: null,
      count: { $sum: 1 },
      value: { $sum: { $multiply: ["$qtyOnHand", { $ifNull: ["$productDoc.costPrice", 0] }] } },
      expired: { $sum: { $cond: [{ $lt: ["$expiryDate", today] }, 1, 0] } },
    } },
  ]);
  return { count: s?.count || 0, value: round2(s?.value || 0), expired: s?.expired || 0 };
};
