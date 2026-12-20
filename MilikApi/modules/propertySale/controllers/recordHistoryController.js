// A record's own history, read from the audit trail (the one place every change is already written):
//   GET /sale/listings/:id/price-history  — a unit's standard and approved price changes (single, bulk)
//   GET /sale/buyers/:id/agent-history    — which sales agent a customer belonged to, and when it moved
//                                           (including moves while still a lead, before conversion)
import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import AuditLog from "../../../models/AuditLog.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleLead from "../models/SaleLead.js";
import SaleAgent from "../models/SaleAgent.js";
import { resolveActiveBusinessId } from "../services/businessScope.js";
import { andInto } from "../services/saleSearch.js";
import { ownListingIds } from "../middleware/advocateScope.js";
import { scopedBuyerFilter } from "./buyersController.js";

const MAX_ENTRIES = 200;
const PRICE_FIELD_LABEL = { askingPrice: "Standard price", approvedPrice: "Approved price" };
const num = (v) => (v == null || v === "" ? null : Number(v));

const historyFor = (business, or, actions) => AuditLog.find({ company: business, $or: or, action: { $in: actions } })
  .sort({ createdAt: -1 }).limit(MAX_ENTRIES)
  .select("createdAt actorName action targetType changes metadata").lean();

export const getListingPriceHistory = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(req.params.id)) return next(createError(404, "Listing not found"));
    const filter = { _id: req.params.id, business };
    if (req.saleAdvocateId) andInto(filter, { _id: { $in: await ownListingIds(req, business) } });
    const listing = await SaleListing.findOne(filter).select("_id askingPrice approvedPrice listedDate createdAt").lean();
    if (!listing) return next(createError(404, "Listing not found"));

    const logs = await historyFor(business, [{ targetType: "SaleListing", targetId: String(listing._id) }],
      ["propertySale.listings.update_price", "propertySale.listings.approve_price"]);
    const data = logs.flatMap((l) => (l.changes || [])
      .filter((c) => PRICE_FIELD_LABEL[c.field])
      .map((c) => ({
        at: l.createdAt,
        by: l.actorName || "",
        what: PRICE_FIELD_LABEL[c.field],
        from: num(c.from),
        to: num(c.to),
        reason: l.metadata?.reason || "",
        bulk: Boolean(l.metadata?.bulk),
      })));
    res.status(200).json({ data, current: { askingPrice: listing.askingPrice, approvedPrice: listing.approvedPrice }, listedAt: listing.listedDate || listing.createdAt });
  } catch (err) {
    next(err);
  }
};

export const getBuyerAgentHistory = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(req.params.id)) return next(createError(404, "Buyer not found"));
    const buyer = await SaleBuyer.findOne(await scopedBuyerFilter(req, business, { _id: req.params.id })).select("_id createdAt").lean();
    if (!buyer) return next(createError(404, "Buyer not found"));

    const leadIds = (await SaleLead.find({ business, convertedBuyer: buyer._id }).select("_id").lean()).map((l) => String(l._id));
    const logs = await historyFor(business, [
      { targetType: "SaleBuyer", targetId: String(buyer._id) },
      ...(leadIds.length ? [{ targetType: "SaleLead", targetId: { $in: leadIds } }] : []),
    ], ["propertySale.buyers.reassign", "propertySale.leads.reassign"]);

    const agentIds = [...new Set(logs.flatMap((l) => (l.changes || []).filter((c) => c.field === "assignedAgent").flatMap((c) => [c.from, c.to]))
      .filter((v) => v && mongoose.isValidObjectId(String(v))).map(String))];
    const names = new Map((agentIds.length ? await SaleAgent.find({ business, _id: { $in: agentIds } }).select("fullName").lean() : [])
      .map((a) => [String(a._id), a.fullName]));
    const nameOf = (id) => (id ? names.get(String(id)) || "Removed agent" : "Unassigned");

    const data = logs.map((l) => {
      const c = (l.changes || []).find((x) => x.field === "assignedAgent") || {};
      return {
        at: l.createdAt,
        by: l.actorName || "",
        from: nameOf(c.from),
        to: nameOf(c.to),
        reason: l.metadata?.reason || "",
        stage: l.targetType === "SaleLead" ? "lead" : "customer",
        how: l.metadata?.transfer ? "agent transfer" : l.metadata?.bulk ? "bulk assign" : "",
      };
    });
    res.status(200).json({ data });
  } catch (err) {
    next(err);
  }
};
