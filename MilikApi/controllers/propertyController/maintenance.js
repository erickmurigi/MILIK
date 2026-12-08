// controllers/maintenanceController.js
import mongoose from "mongoose";
import Maintenance from "../../models/Maintenance.js";
import Unit from "../../models/Unit.js";
import { emitToCompany } from "../../utils/socketManager.js";
import { getPropertyScope, unitScopeMatch } from "../../utils/propertyScope.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import { createError } from "../../utils/error.js";
import { matchTenantIds, matchUnitIds } from "../../utils/listSearch.js";
import { uploadBufferToCloudinary, destroyCloudinaryAsset, publicIdFromCloudinaryUrl } from "../../utils/cloudinaryUpload.js";
import { sendPushToUsers, resolveUsersWithModuleAccess } from "../../utils/pushNotify.js";

const isValidObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));

const scopedMaintenanceQuery = (req, id) => {
  const business = resolveBusinessId(req);
  if (!business) return null;
  return { _id: id, business };
};

const MAX_MAINTENANCE_IMAGES = 10;

// Empty string ("no provider selected") must become null, not be cast as an ObjectId.
const normalizeServiceProvider = (value) => (value && isValidObjectId(value) ? value : null);

// Create maintenance request
export const createMaintenance = async (req, res, next) => {
  const business = resolveBusinessId(req);
  const safeCreate = {};
  for (const key of ["property", "unit", "tenant", ...MAINTENANCE_SAFE_FIELDS]) {
    if (key in req.body) safeCreate[key] = req.body[key];
  }
  if ("serviceProvider" in safeCreate) safeCreate.serviceProvider = normalizeServiceProvider(safeCreate.serviceProvider);
  const newMaintenance = new Maintenance({ ...safeCreate, business });

  try {
    const savedMaintenance = await newMaintenance.save();
    emitToCompany(business, "maintenance:new", savedMaintenance);
    res.status(200).json(savedMaintenance);
  } catch (err) {
    next(err);
  }
};

// Get all maintenance requests
export const getMaintenances = async (req, res, next) => {
  const { status, priority, unit, tenant, search, page = 1, limit = 50 } = req.query;
  try {
    const business = resolveBusinessId(req);
    const filter = { business };
    if (status && status !== "all") filter.status = status;
    if (priority && priority !== "all") filter.priority = priority;
    if (tenant) filter.tenant = tenant;
    if (search && search.trim()) {
      const term = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // a request is also found by its unit, its property, or the tenant who raised it
      const [unitIds, tenantIds] = await Promise.all([matchUnitIds(business, search), matchTenantIds(business, search)]);
      filter.$or = [
        { title: { $regex: term, $options: "i" } },
        { description: { $regex: term, $options: "i" } },
        { assignedTo: { $regex: term, $options: "i" } },
        ...(unitIds.length ? [{ unit: { $in: unitIds } }] : []),
        ...(tenantIds.length ? [{ tenant: { $in: tenantIds } }] : []),
      ];
    }

    const foPropertyIds = await getPropertyScope(req);
    if (foPropertyIds !== null) {
      const foUnits = foPropertyIds.length > 0
        ? await Unit.find({ property: { $in: foPropertyIds }, business }, { _id: 1 }).lean()
        : [];
      const foUnitSet = new Set(foUnits.map((u) => String(u._id)));
      if (unit) {
        if (!foUnitSet.has(String(unit))) {
          return res.status(200).json({ success: true, data: [], total: 0, page: 1, pages: 1 });
        }
        filter.unit = unit;
      } else {
        filter.unit = { $in: [...foUnitSet] };
      }
    } else if (unit) {
      filter.unit = unit;
    }

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);

    const [maintenances, total] = await Promise.all([
      Maintenance.find(filter)
        .populate({ path: "unit", select: "unitNumber property", populate: { path: "property", select: "propertyName name address" } })
        .populate("tenant", "name phone")
        .populate("serviceProvider", "name category phone")
        .sort({ priority: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Maintenance.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: maintenances,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (err) {
    next(err);
  }
};

// Get single maintenance
export const getMaintenance = async (req, res, next) => {
  try {
    const query = scopedMaintenanceQuery(req, req.params.id);
    const maintenance = await Maintenance.findOne(query)
      .populate({ path: "unit", select: "unitNumber property", populate: { path: "property", select: "propertyName name address" } })
      .populate("tenant", "name phone email")
      .populate("serviceProvider", "name category phone")
      .lean();
    if (!maintenance) return next(createError(404, "Maintenance request not found"));

    const foPropertyIds = await getPropertyScope(req);
    if (foPropertyIds !== null) {
      const foSet = new Set(foPropertyIds.map(String));
      const propId = maintenance.unit?.property?._id || maintenance.unit?.property;
      if (!propId || !foSet.has(String(propId))) {
        return next(createError(403, "Not authorized to access this maintenance request"));
      }
    }

    res.status(200).json(maintenance);
  } catch (err) {
    next(err);
  }
};

const MAINTENANCE_SAFE_FIELDS = [
  "title", "description", "priority", "status", "assignedTo", "serviceProvider",
  "estimatedCost", "actualCost", "scheduledDate", "completedDate", "images",
];

// Update maintenance
export const updateMaintenance = async (req, res, next) => {
  try {
    const safeUpdate = {};
    for (const key of MAINTENANCE_SAFE_FIELDS) {
      if (key in req.body) safeUpdate[key] = req.body[key];
    }
    if ("serviceProvider" in safeUpdate) safeUpdate.serviceProvider = normalizeServiceProvider(safeUpdate.serviceProvider);
    const query = scopedMaintenanceQuery(req, req.params.id);
    const updatedMaintenance = await Maintenance.findOneAndUpdate(query, { $set: safeUpdate }, { new: true })
      .populate("serviceProvider", "name category phone")
      .lean();
    if (!updatedMaintenance) return next(createError(404, "Maintenance request not found"));
    res.status(200).json(updatedMaintenance);
  } catch (err) {
    next(err);
  }
};

const VALID_STATUSES = ["pending", "in_progress", "completed", "cancelled"];

// Update maintenance status
export const updateMaintenanceStatus = async (req, res, next) => {
  try {
    const { status, completedDate, actualCost } = req.body;
    if (!VALID_STATUSES.includes(status)) {
      return next(createError(400, `Invalid status. Must be one of: ${VALID_STATUSES.join(", ")}`));
    }
    const updateData = { status };

    if (status === "completed") {
      updateData.completedDate = completedDate || new Date();
      if (actualCost !== undefined) updateData.actualCost = actualCost;
    }

    const query = scopedMaintenanceQuery(req, req.params.id);
    const updatedMaintenance = await Maintenance.findOneAndUpdate(query, { $set: updateData }, { new: true }).lean();
    if (!updatedMaintenance) return next(createError(404, "Maintenance request not found"));

    if (status === "completed" || status === "cancelled") {
      const business = resolveBusinessId(req);
      resolveUsersWithModuleAccess(business, "propertyMgmt")
        .then((userIds) => sendPushToUsers(userIds, {
          title: status === "completed" ? "Maintenance request completed" : "Maintenance request cancelled",
          body: updatedMaintenance.title || "A maintenance request was updated",
          data: { type: "maintenance_status_changed", maintenanceId: String(updatedMaintenance._id), status },
        }))
        .catch(() => {});
    }

    res.status(200).json(updatedMaintenance);
  } catch (err) {
    next(err);
  }
};

// Upload photos for a maintenance request (job-site evidence) — mirrors uploadPropertyImages
// in property.js, scoped to this request's own business instead of a property.
export const uploadMaintenanceImages = async (req, res, next) => {
  try {
    const query = scopedMaintenanceQuery(req, req.params.id);
    const maintenance = query && (await Maintenance.findOne(query));
    if (!maintenance) return next(createError(404, "Maintenance request not found"));

    const files = req.files || [];
    if (files.length === 0) return next(createError(400, "No image files provided"));

    const existingCount = (maintenance.images || []).length;
    if (existingCount + files.length > MAX_MAINTENANCE_IMAGES) {
      return next(
        createError(
          400,
          `A maintenance request can have at most ${MAX_MAINTENANCE_IMAGES} images (${existingCount} already uploaded).`
        )
      );
    }

    const uploaded = await Promise.all(
      files.map((file) =>
        uploadBufferToCloudinary(file.buffer, {
          folder: `maintenance/${maintenance._id}`,
          resource_type: "image",
        })
      )
    );

    maintenance.images = [...(maintenance.images || []), ...uploaded.map((r) => r.secure_url)];
    const updated = await maintenance.save();

    res.status(200).json({ images: updated.images });
  } catch (err) {
    next(err);
  }
};

// Delete a single photo from a maintenance request
export const deleteMaintenanceImage = async (req, res, next) => {
  try {
    const query = scopedMaintenanceQuery(req, req.params.id);
    const maintenance = query && (await Maintenance.findOne(query));
    if (!maintenance) return next(createError(404, "Maintenance request not found"));

    const { url } = req.body || {};
    if (!url || !(maintenance.images || []).includes(url)) {
      return next(createError(400, "Image not found on this request"));
    }

    maintenance.images = (maintenance.images || []).filter((img) => img !== url);
    const updated = await maintenance.save();

    const publicId = publicIdFromCloudinaryUrl(url);
    if (publicId) await destroyCloudinaryAsset(publicId);

    res.status(200).json({ images: updated.images });
  } catch (err) {
    next(err);
  }
};

// Delete maintenance
export const deleteMaintenance = async (req, res, next) => {
  try {
    const query = scopedMaintenanceQuery(req, req.params.id);
    const deleted = await Maintenance.findOneAndDelete(query);
    if (!deleted) return next(createError(404, "Maintenance request not found"));
    res.status(200).json({ message: "Maintenance request deleted successfully" });
  } catch (err) {
    next(err);
  }
};

// Get maintenance stats
export const getMaintenanceStats = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    if (!business || !mongoose.Types.ObjectId.isValid(String(business))) {
      return next(createError(400, "Missing business"));
    }

    const [result] = await Maintenance.aggregate([
      { $match: { business: new mongoose.Types.ObjectId(String(business)), ...(await unitScopeMatch(req)) } },
      {
        $group: {
          _id: null,
          total:       { $sum: 1 },
          pending:     { $sum: { $cond: [{ $eq: ["$status", "pending"] },      1, 0] } },
          inProgress:  { $sum: { $cond: [{ $eq: ["$status", "in_progress"] },  1, 0] } },
          completed:   { $sum: { $cond: [{ $eq: ["$status", "completed"] },    1, 0] } },
          cancelled:   { $sum: { $cond: [{ $eq: ["$status", "cancelled"] },    1, 0] } },
          highPriority:{ $sum: { $cond: [{ $eq: ["$priority", "high"] },       1, 0] } },
          emergency:   { $sum: { $cond: [{ $eq: ["$priority", "emergency"] },  1, 0] } },
          totalCost:   { $sum: { $cond: [{ $eq: ["$status", "completed"] }, "$actualCost", 0] } },
        },
      },
    ]);

    res.status(200).json({
      total:        result?.total        ?? 0,
      pending:      result?.pending      ?? 0,
      inProgress:   result?.inProgress   ?? 0,
      completed:    result?.completed    ?? 0,
      cancelled:    result?.cancelled    ?? 0,
      highPriority: result?.highPriority ?? 0,
      emergency:    result?.emergency    ?? 0,
      totalCost:    result?.totalCost    ?? 0,
    });
  } catch (err) {
    next(err);
  }
};
