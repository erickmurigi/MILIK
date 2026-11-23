import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import { logAuditEvent, diffFields } from "../../../utils/auditLogger.js";
import { round2 } from "../../../utils/math.js";
import SaleListing from "../models/SaleListing.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleAdvocate from "../models/SaleAdvocate.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleProject from "../models/SaleProject.js";
import SaleSettings from "../models/SaleSettings.js";
import { cleanAttributes, typeValue } from "../services/listingAttributes.js";
import { PROJECT_WITH_AGENT, withEffectiveAgent } from "../services/listingAgent.js";
import { PROJECT_WITH_ADVOCATE, withEffectiveAdvocate } from "../services/listingAdvocate.js";
import { currentUserId, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import { deleteImageFile } from "../middleware/listingImageUpload.js";
import { andInto, wordsSearchFilter } from "../services/saleSearch.js";
import { ownListingIds } from "../middleware/advocateScope.js";
import { hasExplicitSaleGrant, PROJECT_UNITS_RESOURCE } from "../middleware/agentScope.js";

const CREATE_STATUSES = ["available", "withdrawn"];

// The extra fields the company defined for a property type (empty for a type without any)
const typeFields = async (business, propertyType) => {
  const settings = await SaleSettings.findOne({ business }).select("propertyTypes").lean();
  return (settings?.propertyTypes ?? []).find((t) => typeValue(t.name) === typeValue(propertyType))?.fields ?? [];
};

// Validates the project a new unit is created in, and normalises the unit fields.
// Returns an error (to pass to next) or null; mutates `body` (trimmed unitNumber/block).
const checkUnitFields = async (body, business) => {
  if (!body.project) {
    body.project = null;
    body.unitNumber = "";
    body.block = "";
    body.floor = "";
    return null;
  }
  if (!mongoose.isValidObjectId(String(body.project))) return createError(400, "Invalid project");
  const project = await SaleProject.findOne({ _id: body.project, business }).select("status").lean();
  if (!project) return createError(400, "Project not found");
  if (project.status === "archived") return createError(400, "This project is archived — restore it before adding units");
  body.unitNumber = String(body.unitNumber ?? "").trim();
  body.block = String(body.block ?? "").trim();
  body.floor = String(body.floor ?? "").trim();
  if (!body.unitNumber) return createError(400, "Unit number is required for a unit inside a project");
  return null;
};

// Discount-approval helper: a listing's effective selling price is its approved price if one has
// been set, else its standard asking price. Shared by offersController's accept-offer gate too.
export const effectiveListingPrice = (listing) =>
  listing?.approvedPrice != null ? Number(listing.approvedPrice) : Number(listing?.askingPrice || 0);

// Numeric-aware ordering so "Plot 2" sorts before "Plot 10" in a project's unit list
const withUnitOrdering = (query, on) => (on ? query.collation({ locale: "en", numericOrdering: true }) : query);

const duplicateUnitError = (err) =>
  err?.code === 11000 && /unitNumber|project/.test(String(err.message)) ? createError(409, "That unit number already exists in this project") : null;

const sanitizeListingBody = (body) => {
  const out = { ...body };
  if ("assignedAgent" in out) out.assignedAgent = out.assignedAgent || null;
  if ("assignedAdvocate" in out) out.assignedAdvocate = out.assignedAdvocate || null;
  if ("askingPrice" in out)   out.askingPrice   = out.askingPrice   !== "" && out.askingPrice   != null ? Number(out.askingPrice)   : 0;
  if ("size" in out)          out.size          = out.size          !== "" && out.size          != null ? Number(out.size)          : null;
  if ("netArea" in out)       out.netArea       = out.netArea       !== "" && out.netArea       != null ? Number(out.netArea)       : null;
  if ("balconyArea" in out)   out.balconyArea   = out.balconyArea   !== "" && out.balconyArea   != null ? Number(out.balconyArea)   : 0;
  if ("floor" in out)         out.floor         = String(out.floor ?? "").trim();
  if ("listedDate" in out)    out.listedDate    = out.listedDate    || null;
  // grossArea is always derived (model pre-validate hook) and approvedPrice* is only ever set by
  // approveListingPrice — never accepted through the generic create/update body.
  delete out.grossArea;
  delete out.approvedPrice;
  delete out.approvedPriceBy;
  delete out.approvedPriceAt;
  delete out.approvedPriceReason;
  return out;
};

export const listListings = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const bId = new mongoose.Types.ObjectId(String(business));
    const { search = "", status = "", statuses = "", propertyType = "", agentId = "", projectId = "", project = "", block = "", floor = "", minPrice = "", maxPrice = "", minArea = "", maxArea = "", page = 1, limit = 50 } = req.query;
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);
    const filter = { business };
    // `statuses` (comma-separated, for an "Available + Reserved" style multi-status view) takes
    // precedence over the single `status` param when both are somehow sent.
    if (statuses) filter.status = { $in: statuses.split(",").map((s) => s.trim()).filter(Boolean) };
    else if (status) filter.status = status;
    if (propertyType) filter.propertyType = propertyType;
    // An agent's listings are those assigned to them plus units that inherit them from their project
    const andClauses = [];
    if (agentId) {
      if (!mongoose.isValidObjectId(String(agentId))) return next(createError(400, "Invalid agent"));
      const agentProjects = await SaleProject.distinct("_id", { business, assignedAgent: agentId });
      andClauses.push(
        agentProjects.length
          ? { $or: [{ assignedAgent: agentId }, { assignedAgent: null, project: { $in: agentProjects } }] }
          : { assignedAgent: agentId }
      );
    }
    if (andClauses.length) filter.$and = andClauses;
    if (block) filter.block = block;
    if (floor) filter.floor = floor;
    if (minPrice || maxPrice) {
      filter.askingPrice = {};
      if (minPrice) filter.askingPrice.$gte = Number(minPrice);
      if (maxPrice) filter.askingPrice.$lte = Number(maxPrice);
    }
    // Area range is checked against grossArea — scoped to listings with an area breakdown at all
    // (plots/land using the legacy `size` field have no grossArea and are correctly excluded).
    if (minArea || maxArea) {
      filter.grossArea = {};
      if (minArea) filter.grossArea.$gte = Number(minArea);
      if (maxArea) filter.grossArea.$lte = Number(maxArea);
    }

    // Project scope: a project id, "any" (units only), "none" (standalone only). Default: every sellable item,
    // so offer/deal pickers keep seeing units and standalone listings alike.
    let scope = {};
    let aggScope = {};
    if (projectId) {
      if (!mongoose.isValidObjectId(String(projectId))) return next(createError(400, "Invalid project"));
      scope = { project: projectId };
      aggScope = { project: new mongoose.Types.ObjectId(String(projectId)) };
    } else if (project === "any") {
      scope = aggScope = { project: { $ne: null } };
    } else if (project === "none") {
      scope = aggScope = { project: null };
    }
    Object.assign(filter, scope);

    // Substring search over what a person remembers about a listing: title, number, unit, location, type, title deed
    andInto(filter, wordsSearchFilter(search, ["title", "listingNumber", "unitNumber", "location", "town", "county", "propertyType", "titleDeedNumber"]));

    // advocate-scoped user (mandatory, ungated) can only see listings they're the default advocate for
    const scopedListingIds = req.saleAdvocateId ? await ownListingIds(req, business) : null;
    if (scopedListingIds) andInto(filter, { _id: { $in: scopedListingIds } });

    const [listings, total, statsRaw] = await Promise.all([
      withUnitOrdering(SaleListing.find(filter), Boolean(projectId))
        .populate("assignedAgent", "fullName agentNumber phone")
        .populate("assignedAdvocate", "fullName advocateNumber firm phone")
        .populate(PROJECT_WITH_AGENT)
      .populate(PROJECT_WITH_ADVOCATE)
        .sort(projectId ? { block: 1, unitNumber: 1 } : { createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      SaleListing.countDocuments(filter),
      SaleListing.aggregate([
        { $match: { $and: [
          { business: bId },
          ...(Object.keys(aggScope).length ? [aggScope] : []),
          ...(scopedListingIds ? [{ _id: { $in: scopedListingIds } }] : []),
        ] } },
        { $group: { _id: "$status", count: { $sum: 1 }, totalValue: { $sum: "$askingPrice" } } },
      ]),
    ]);
    const statsMap = Object.fromEntries(statsRaw.map((s) => [s._id, { count: s.count, totalValue: s.totalValue }]));
    const stats = {
      available:     statsMap.available     || { count: 0, totalValue: 0 },
      reserved:      statsMap.reserved      || { count: 0, totalValue: 0 },
      under_contract: statsMap.under_contract || { count: 0, totalValue: 0 },
      sold:          statsMap.sold          || { count: 0, totalValue: 0 },
      withdrawn:     statsMap.withdrawn     || { count: 0, totalValue: 0 },
    };
    res.status(200).json({ data: listings.map((l) => withEffectiveAdvocate(withEffectiveAgent(l))), total, page: pageNum, pages: Math.ceil(total / limitNum) || 1, stats });
  } catch (err) {
    next(err);
  }
};

export const getListing = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { _id: req.params.id, business };
    if (req.saleAdvocateId) andInto(filter, { _id: { $in: await ownListingIds(req, business) } });
    const listing = await SaleListing.findOne(filter)
      .populate("assignedAgent", "fullName agentNumber phone email commissionRate commissionType")
      .populate("assignedAdvocate", "fullName advocateNumber firm phone email")
      .populate(PROJECT_WITH_AGENT)
      .populate(PROJECT_WITH_ADVOCATE)
      .lean();
    if (!listing) return next(createError(404, "Listing not found"));
    // Another agent's commission terms aren't for an own-records-only sales agent to see
    if (req.saleAgentId && listing.assignedAgent && String(listing.assignedAgent._id) !== String(req.saleAgentId)) {
      const { commissionRate: _r, commissionType: _t, ...publicAgent } = listing.assignedAgent;
      listing.assignedAgent = publicAgent;
    }
    res.status(200).json(withEffectiveAdvocate(withEffectiveAgent(listing)));
  } catch (err) {
    next(err);
  }
};

export const createListing = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);

    // acceptedOffer is server-managed. A new listing may only start as available/withdrawn —
    // reserved / under_contract / sold are driven by the offers + deals workflow.
    // images are managed only through the upload/delete image endpoints.
    const { acceptedOffer: _ao, images: _im, ...rawBody } = req.body;
    if (rawBody.status && !CREATE_STATUSES.includes(rawBody.status)) {
      return next(createError(400, `A new listing can only be created as ${CREATE_STATUSES.join(" or ")}`));
    }
    const body = sanitizeListingBody(rawBody);
    // A sales agent's own listing (a resale mandate they brought in) is assigned to them and stands alone —
    // a unit inside a project needs the explicit "add single unit" right.
    if (req.saleAgentId) {
      body.assignedAgent = req.saleAgentId;
      if (body.project && !hasExplicitSaleGrant(req, business, PROJECT_UNITS_RESOURCE, "add")) {
        return next(createError(403, "You don't have the right to add units to a project — ask a sales manager, or create this as a standalone listing"));
      }
    }
    if (body.assignedAgent) {
      const agent = await SaleAgent.findOne({ _id: body.assignedAgent, business, status: "active" }).lean();
      if (!agent) return next(createError(400, "Assigned agent not found or inactive"));
    }
    if (body.assignedAdvocate) {
      const advocate = await SaleAdvocate.findOne({ _id: body.assignedAdvocate, business, status: "active" }).lean();
      if (!advocate) return next(createError(400, "Assigned advocate not found or inactive"));
    }
    const unitError = await checkUnitFields(body, business);
    if (unitError) return next(unitError);
    const cleaned = cleanAttributes(await typeFields(business, body.propertyType ?? "plot"), body.attributes);
    if (cleaned.error) return next(createError(400, cleaned.error));
    body.attributes = cleaned.attributes;

    const listingNumber = await generateSequentialNumber(SaleListing, business, "LST");
    const listing = await SaleListing.create({
      ...body,
      business,
      listingNumber,
      createdBy: userId,
      updatedBy: userId,
    });
    const populated = await SaleListing.findById(listing._id)
      .populate("assignedAgent", "fullName agentNumber phone")
      .populate("assignedAdvocate", "fullName advocateNumber firm phone")
      .populate(PROJECT_WITH_AGENT)
      .populate(PROJECT_WITH_ADVOCATE)
      .lean();
    res.status(201).json(withEffectiveAdvocate(withEffectiveAgent(populated)));
  } catch (err) {
    next(duplicateUnitError(err) || err);
  }
};

export const updateListing = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    // Resolved once and ANDed into each lookup below via andInto — never spread as a second literal
    // `_id:` key, since that would silently overwrite the existing `_id: req.params.id` instead of
    // ANDing with it (plain JS object-key collision, not a Mongo-level merge).
    const allowedListingIds = req.saleAdvocateId ? await ownListingIds(req, business) : null;
    const scopeListing = (filter) => (allowedListingIds ? andInto(filter, { _id: { $in: allowedListingIds } }) : filter);
    // status is stripped: every status change must go through updateListingStatus (deal/offer guards).
    // acceptedOffer is server-managed by the offer workflow.
    // images are managed only through the upload/delete image endpoints (a generic edit must not overwrite them).
    // project is stripped too: units are attached/detached only through the project endpoints (moving a unit that
    // has offers or deals would distort project figures).
    const { business: _b, listingNumber: _n, createdBy: _c, status: _s, acceptedOffer: _ao, images: _im, project: _p, ...rawUpdates } = req.body;
    const updates = sanitizeListingBody(rawUpdates);
    // A sales agent can't hand their listing to someone else (routes/listings.js already limits them to it)
    if (req.saleAgentId) delete updates.assignedAgent;

    if (updates.assignedAgent) {
      const agent = await SaleAgent.findOne({ _id: updates.assignedAgent, business, status: "active" }).lean();
      if (!agent) return next(createError(400, "Assigned agent not found or inactive"));
    }
    if (updates.assignedAdvocate) {
      const advocate = await SaleAdvocate.findOne({ _id: updates.assignedAdvocate, business, status: "active" }).lean();
      if (!advocate) return next(createError(400, "Assigned advocate not found or inactive"));
    }

    // Custom field values are checked against the (possibly new) property type. Changing the type without sending
    // values clears them, since the old type's fields no longer apply.
    if ("attributes" in updates || "propertyType" in updates) {
      const current = await SaleListing.findOne(scopeListing({ _id: req.params.id, business })).select("propertyType").lean();
      if (!current) return next(createError(404, "Listing not found"));
      const nextType = updates.propertyType ?? current.propertyType;
      if ("attributes" in updates) {
        const cleaned = cleanAttributes(await typeFields(business, nextType), updates.attributes);
        if (cleaned.error) return next(createError(400, cleaned.error));
        updates.attributes = cleaned.attributes;
      } else if (typeValue(nextType) !== typeValue(current.propertyType)) {
        updates.attributes = {};
      }
    }

    // unitNumber / block / floor only make sense on a unit, and a unit must keep its number (looked up only when they change)
    if ("unitNumber" in updates || "block" in updates || "floor" in updates) {
      const existing = await SaleListing.findOne(scopeListing({ _id: req.params.id, business })).select("project").lean();
      if (!existing) return next(createError(404, "Listing not found"));
      if (existing.project) {
        if ("unitNumber" in updates) {
          updates.unitNumber = String(updates.unitNumber ?? "").trim();
          if (!updates.unitNumber) return next(createError(400, "Unit number is required for a unit inside a project"));
        }
        if ("block" in updates) updates.block = String(updates.block ?? "").trim();
        if ("floor" in updates) updates.floor = String(updates.floor ?? "").trim();
      } else {
        delete updates.unitNumber;
        delete updates.block;
        delete updates.floor;
      }
    }

    // Captured before the update — "any change to the selling price must be recorded" (only
    // askingPrice is audited here; approvedPrice has its own, separately-approved audit trail
    // via approveListingPrice below).
    const before = "askingPrice" in updates
      ? await SaleListing.findOne(scopeListing({ _id: req.params.id, business })).select("askingPrice listingNumber").lean()
      : null;

    // grossArea is derived in a pre("validate") DOCUMENT hook on the model, which Mongoose never
    // runs for a query-level findOneAndUpdate (only for .create()/.save()/insertMany) — so editing
    // just one of netArea/balconyArea through this endpoint would otherwise leave grossArea stale.
    // Resolved explicitly here instead, against whichever of the two isn't in this update.
    if ("netArea" in updates || "balconyArea" in updates) {
      const currentArea = await SaleListing.findOne(scopeListing({ _id: req.params.id, business })).select("netArea balconyArea").lean();
      if (!currentArea) return next(createError(404, "Listing not found"));
      const resolvedNet = "netArea" in updates ? updates.netArea : currentArea.netArea;
      const resolvedBalcony = "balconyArea" in updates ? updates.balconyArea : currentArea.balconyArea;
      updates.grossArea = resolvedNet == null ? null : round2(Number(resolvedNet) + Number(resolvedBalcony || 0));
    }

    const listing = await SaleListing.findOneAndUpdate(
      scopeListing({ _id: req.params.id, business }),
      { ...updates, updatedBy: userId },
      { new: true, runValidators: true }
    )
      .populate("assignedAgent", "fullName agentNumber phone")
      .populate("assignedAdvocate", "fullName advocateNumber firm phone")
      .populate(PROJECT_WITH_AGENT)
      .populate(PROJECT_WITH_ADVOCATE)
      .lean();
    if (!listing) return next(createError(404, "Listing not found"));

    if (before) {
      const changes = diffFields(before, listing, ["askingPrice"]);
      if (changes.length) {
        await logAuditEvent({
          req, company: business,
          action: "propertySale.listings.update_price",
          category: "propertySale",
          severity: "important",
          targetType: "SaleListing",
          targetId: listing._id,
          targetName: listing.listingNumber,
          message: `Changed standard selling price for ${listing.listingNumber}`,
          changes,
        });
      }
    }

    res.status(200).json(withEffectiveAdvocate(withEffectiveAgent(listing)));
  } catch (err) {
    next(duplicateUnitError(err) || err);
  }
};

// Approve a discounted selling price (Approved Selling Price below Standard Selling Price).
// Separate, elevated-permission endpoint — never reachable through the generic updateListing body.
export const approveListingPrice = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { approvedPrice, reason } = req.body;

    const filter = { _id: req.params.id, business };
    if (req.saleAdvocateId) andInto(filter, { _id: { $in: await ownListingIds(req, business) } });
    const listing = await SaleListing.findOne(filter);
    if (!listing) return next(createError(404, "Listing not found"));

    const price = Number(approvedPrice);
    if (!Number.isFinite(price) || price < 0) return next(createError(400, "A valid approved price is required"));
    // Equal to askingPrice is valid — it's how a previously-approved discount is cleared back to standard.
    if (price > listing.askingPrice) return next(createError(400, "Approved price cannot exceed the standard selling price"));

    const before = { approvedPrice: listing.approvedPrice };
    listing.approvedPrice = price;
    listing.approvedPriceBy = userId;
    listing.approvedPriceAt = new Date();
    listing.approvedPriceReason = String(reason || "").trim();
    listing.updatedBy = userId;
    await listing.save();

    await logAuditEvent({
      req, company: business,
      action: "propertySale.listings.approve_price",
      category: "propertySale",
      severity: "critical",
      targetType: "SaleListing",
      targetId: listing._id,
      targetName: listing.listingNumber,
      message: `Approved selling price Ksh ${price.toLocaleString()} for ${listing.listingNumber}`,
      changes: diffFields(before, { approvedPrice: price }, ["approvedPrice"]),
      metadata: { reason: listing.approvedPriceReason },
    });

    const populated = await SaleListing.findById(listing._id)
      .populate("assignedAgent", "fullName agentNumber phone")
      .populate("assignedAdvocate", "fullName advocateNumber firm phone")
      .populate(PROJECT_WITH_AGENT)
      .populate(PROJECT_WITH_ADVOCATE)
      .lean();
    res.status(200).json(withEffectiveAdvocate(withEffectiveAgent(populated)));
  } catch (err) {
    next(err);
  }
};

export const deleteListing = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { _id: req.params.id, business };
    if (req.saleAdvocateId) andInto(filter, { _id: { $in: await ownListingIds(req, business) } });
    const listing = await SaleListing.findOne(filter);
    if (!listing) return next(createError(404, "Listing not found"));
    if (["under_contract", "sold"].includes(listing.status)) {
      return next(createError(400, "Cannot delete a listing that is under contract or sold"));
    }
    await listing.deleteOne();
    listing.images?.forEach(deleteImageFile);
    res.status(200).json({ message: "Listing deleted" });
  } catch (err) {
    next(err);
  }
};

export const uploadListingImages = async (req, res, next) => {
  // The upload middleware has already written the processed images to disk — remove them again
  // whenever they don't end up attached to a listing (404, save failure, etc.).
  let attached = false;
  const discardUploads = () => req.files?.forEach((f) => deleteImageFile(f.filename));
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    if (!req.files?.length) return next(createError(400, "No valid images uploaded"));
    const imageFilter = { _id: req.params.id, business };
    if (req.saleAdvocateId) andInto(imageFilter, { _id: { $in: await ownListingIds(req, business) } });
    const listing = await SaleListing.findOne(imageFilter);
    if (!listing) {
      discardUploads();
      return next(createError(404, "Listing not found"));
    }
    const newUrls = req.files.map((f) => `/uploads/sale-listings/${f.filename}`);
    listing.images.push(...newUrls);
    listing.updatedBy = userId;
    await listing.save();
    attached = true;
    res.status(200).json({ images: listing.images });
  } catch (err) {
    if (!attached) discardUploads();
    next(err);
  }
};

export const removeListingImage = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { url } = req.body;
    if (!url) return next(createError(400, "Image URL required"));
    const removeFilter = { _id: req.params.id, business };
    if (req.saleAdvocateId) andInto(removeFilter, { _id: { $in: await ownListingIds(req, business) } });
    const listing = await SaleListing.findOne(removeFilter);
    if (!listing) return next(createError(404, "Listing not found"));
    // Only a photo that is on this listing may be removed (and its file deleted): the URL comes from the client
    if (!listing.images.includes(url)) return next(createError(404, "Image not found on this listing"));
    listing.images = listing.images.filter((u) => u !== url);
    listing.updatedBy = userId;
    await listing.save();
    deleteImageFile(url);
    res.status(200).json({ images: listing.images });
  } catch (err) {
    next(err);
  }
};

export const updateListingStatus = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const VALID = ["available", "reserved", "blocked", "under_contract", "sold", "withdrawn"];
    const { status } = req.body;
    if (!VALID.includes(status)) return next(createError(400, "Invalid listing status"));

    const statusFilter = { _id: req.params.id, business };
    if (req.saleAdvocateId) andInto(statusFilter, { _id: { $in: await ownListingIds(req, business) } });
    const existing = await SaleListing.findOne(statusFilter).lean();
    if (!existing) return next(createError(404, "Listing not found"));
    if (existing.status === "sold") {
      return next(createError(400, "A sold listing cannot be manually re-listed — cancel the deal instead"));
    }
    if (existing.status === status) return res.status(200).json(existing);

    // under_contract / sold are only reachable through the deals workflow; and a listing that has a
    // live (active/closed) deal must not be moved back to a pre-contract status by hand.
    const deals = await SaleDeal.find({
      business,
      listing: existing._id,
      status: { $in: ["active", "closed"] },
    }).select("status").lean();
    const hasActiveDeal = deals.some((d) => d.status === "active");
    const hasClosedDeal = deals.some((d) => d.status === "closed");

    if (status === "under_contract" && !hasActiveDeal) {
      return next(createError(400, "A listing can only be set to under contract through an active deal — create the deal in the Deals workflow"));
    }
    if (status === "sold" && !hasClosedDeal) {
      return next(createError(400, "A listing can only be marked sold by closing its deal in the Deals workflow"));
    }
    if (["available", "reserved", "blocked"].includes(status) && (hasActiveDeal || hasClosedDeal)) {
      return next(createError(400, "This listing has an active or closed deal — cancel the deal instead of changing the listing status manually"));
    }

    const listing = await SaleListing.findOneAndUpdate(
      { _id: req.params.id, business },
      { status, updatedBy: userId },
      { new: true }
    ).lean();
    res.status(200).json(listing);
  } catch (err) {
    next(err);
  }
};
