import InvPOSSettings from "../models/InvPOSSettings.js";

// Margin alerts. One rule everywhere (products list, dashboard, filters):
//   net    = what the business keeps per unit before cost (the price without VAT when shelf prices include it)
//   margin = (net - cost) / net, as a %
//   below cost = net < cost;  low margin = at or above cost but under the company's target %.
// Only products with both a cost and a selling price can be judged; the rest are never flagged.

export const DEFAULT_MIN_MARGIN = 10;

export const marginSettings = async (business) => {
  const s = await InvPOSSettings.findOne({ business }).select("pricesIncludeVat minMarginPercent").lean();
  return {
    pricesIncludeVat: s?.pricesIncludeVat ?? true,
    minMarginPercent: Number.isFinite(Number(s?.minMarginPercent)) ? Number(s.minMarginPercent) : DEFAULT_MIN_MARGIN,
  };
};

/** Margin % of one product (null when it cannot be judged). */
export const marginOf = (p, pricesIncludeVat = true) => {
  const cost = Number(p?.costPrice || 0);
  const price = Number(p?.sellingPrice || 0);
  if (!(cost > 0) || !(price > 0)) return null;
  const net = pricesIncludeVat ? price / (1 + Number(p?.vatRate || 0) / 100) : price;
  return Math.round(((net - cost) / net) * 1000) / 10;
};

/** "below_cost" | "low" | null for one product. */
export const marginFlag = (p, { pricesIncludeVat = true, minMarginPercent = DEFAULT_MIN_MARGIN } = {}) => {
  const m = marginOf(p, pricesIncludeVat);
  if (m === null) return null;
  if (m < 0) return "below_cost";
  return minMarginPercent > 0 && m < minMarginPercent ? "low" : null;
};

// the same rule as a Mongo expression, so lists and counts filter in the database
const netExpr = (incl) => (incl
  ? { $divide: ["$sellingPrice", { $add: [1, { $divide: [{ $ifNull: ["$vatRate", 0] }, 100] }] }] }
  : "$sellingPrice");
const judgeable = [{ $gt: ["$costPrice", 0] }, { $gt: ["$sellingPrice", 0] }];

const belowCostExpr = (incl) => ({ $and: [...judgeable, { $lt: [netExpr(incl), "$costPrice"] }] });
// net >= cost and (net - cost) < target% of net  <=>  cost <= net and cost > net * (1 - target/100)
const lowExpr = (incl, target) => ({
  $and: [...judgeable, { $gte: [netExpr(incl), "$costPrice"] }, { $gt: ["$costPrice", { $multiply: [netExpr(incl), 1 - target / 100] }] }],
});

/** A find() filter for ?margin=below_cost | low | alert (either). Null for anything else. */
export const marginFilter = (kind, { pricesIncludeVat = true, minMarginPercent = DEFAULT_MIN_MARGIN } = {}) => {
  const target = Math.max(0, Number(minMarginPercent) || 0);
  if (kind === "below_cost") return { $expr: belowCostExpr(pricesIncludeVat) };
  if (kind === "low") return target > 0 ? { $expr: lowExpr(pricesIncludeVat, target) } : { _id: null };
  if (kind === "alert") {
    return { $expr: target > 0 ? { $or: [belowCostExpr(pricesIncludeVat), lowExpr(pricesIncludeVat, target)] } : belowCostExpr(pricesIncludeVat) };
  }
  return null;
};

/** How many active products sell below cost / under the target, for the dashboard and list toolbar. */
export const marginCounts = async (Model, match, settings) => {
  const target = Math.max(0, Number(settings.minMarginPercent) || 0);
  const [row] = await Model.aggregate([
    { $match: { ...match, active: { $ne: false } } },
    { $group: {
      _id: null,
      belowCost: { $sum: { $cond: [belowCostExpr(settings.pricesIncludeVat), 1, 0] } },
      low: { $sum: target > 0 ? { $cond: [lowExpr(settings.pricesIncludeVat, target), 1, 0] } : 0 },
    } },
  ]);
  return { belowCost: row?.belowCost || 0, low: row?.low || 0, target };
};
