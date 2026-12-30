import mongoose from "mongoose";
import Inspection from "../../models/Inspection.js";
import SequenceCounter from "../../models/SequenceCounter.js";
import { getPmsBillingSettings } from "../../utils/sequenceService.js";
import { emitToCompany } from "../../utils/socketManager.js";
import { getPropertyScope, propertyScopeMatch } from "../../utils/propertyScope.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import { createError } from "../../utils/error.js";
import { dayRangeFilter } from "../../utils/dateFilters.js";
import { uploadBufferToCloudinary, destroyCloudinaryAsset, publicIdFromCloudinaryUrl } from "../../utils/cloudinaryUpload.js";

const MAX_INSPECTION_IMAGES = 10;

const scopedInspectionQuery = (req, id) => {
  const business = resolveBusinessId(req);
  if (!business) return null;
  return { _id: id, business };
};

const buildInspectionNumber = async (businessId) => {
  const { inspectionPrefix } = await getPmsBillingSettings(businessId);
  const counter = await SequenceCounter.findOneAndUpdate(
    { business: String(businessId), key: "inspection_no" },
    { $inc: { sequence: 1 } },
    { upsert: true, new: true }
  ).lean();
  return `${inspectionPrefix}-${String(counter.sequence).padStart(5, "0")}`;
};

export const createInspection = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    if (!business) {
      return next(createError(400, "Business context is required"));
    }

    const safeCreate = {};
    for (const key of INSPECTION_SAFE_FIELDS) {
      if (key in req.body) safeCreate[key] = req.body[key];
    }
    const payload = {
      ...safeCreate,
      business,
      inspectionNumber: String(req.body?.inspectionNumber || "").trim() || await buildInspectionNumber(business),
    };

    const created = await Inspection.create(payload);
    const inspection = await Inspection.findById(created._id)
      .populate("property", "propertyName propertyCode")
      .populate("unit", "unitNumber property")
      .populate("tenant", "name phone")
      .lean();

    emitToCompany(business, "inspection:new", inspection);
    res.status(201).json(inspection);
  } catch (error) {
    next(error);
  }
};

export const getInspections = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    if (!business) {
      return next(createError(400, "Business context is required"));
    }

    const { status, type, property, unit, tenant, search, from, to, page = 1, limit = 50 } = req.query;
    const filter = { business };
    if (status && status !== "all") filter.status = status;
    if (type && type !== "all") filter.type = type;
    if (property && property !== "all") filter.property = property;
    if (unit) filter.unit = unit;
    if (tenant) filter.tenant = tenant;
    // scheduled between two East Africa business days
    const scheduled = dayRangeFilter({ from, to });
    if (scheduled) filter.scheduledDate = scheduled;
    if (search && search.trim()) {
      const term = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { title: { $regex: term, $options: "i" } },
        { notes: { $regex: term, $options: "i" } },
        { inspectionNumber: { $regex: term, $options: "i" } },
      ];
    }

    const foPropertyIds = await getPropertyScope(req);
    if (foPropertyIds !== null) {
      if (filter.property) {
        const foSet = new Set(foPropertyIds.map(String));
        if (!foSet.has(String(filter.property))) {
          return res.status(200).json({ success: true, data: [], total: 0, page: 1, pages: 1 });
        }
      } else {
        filter.property = { $in: foPropertyIds };
      }
    }

    const pageNum  = Math.max(parseInt(page,  10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);

    const [inspections, total] = await Promise.all([
      Inspection.find(filter)
        .populate("property", "propertyName propertyCode")
        .populate("unit", "unitNumber property")
        .populate("tenant", "name phone")
        .sort({ scheduledDate: -1, createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Inspection.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: inspections,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (error) {
    next(error);
  }
};

export const getInspection = async (req, res, next) => {
  try {
    const query = scopedInspectionQuery(req, req.params.id);
    const inspection = await Inspection.findOne(query)
      .populate("property", "propertyName propertyCode address")
      .populate("unit", "unitNumber property")
      .populate("tenant", "name phone email")
      .lean();

    if (!inspection) {
      return next(createError(404, "Inspection not found"));
    }

    const foPropertyIds = await getPropertyScope(req);
    if (foPropertyIds !== null) {
      const foSet = new Set(foPropertyIds.map(String));
      const propId = inspection.property?._id || inspection.property;
      if (!propId || !foSet.has(String(propId))) {
        return next(createError(403, "Not authorized to access this inspection"));
      }
    }

    res.status(200).json(inspection);
  } catch (error) {
    next(error);
  }
};

const INSPECTION_SAFE_FIELDS = [
  "property", "unit", "tenant", "inspectionNumber", "type", "status",
  "inspectorName", "scheduledDate", "completedDate", "score", "issuesFound",
  "recommendations", "nextInspectionDate", "tenantPresent", "notes", "photosCount", "images",
];

// Upload photos for an inspection (move-in/move-out/damage evidence) — mirrors
// uploadMaintenanceImages in maintenance.js.
export const uploadInspectionImages = async (req, res, next) => {
  try {
    const query = scopedInspectionQuery(req, req.params.id);
    const inspection = query && (await Inspection.findOne(query));
    if (!inspection) return next(createError(404, "Inspection not found"));

    const files = req.files || [];
    if (files.length === 0) return next(createError(400, "No image files provided"));

    const existingCount = (inspection.images || []).length;
    if (existingCount + files.length > MAX_INSPECTION_IMAGES) {
      return next(
        createError(
          400,
          `An inspection can have at most ${MAX_INSPECTION_IMAGES} images (${existingCount} already uploaded).`
        )
      );
    }

    const uploaded = await Promise.all(
      files.map((file) =>
        uploadBufferToCloudinary(file.buffer, {
          folder: `inspections/${inspection._id}`,
          resource_type: "image",
        })
      )
    );

    inspection.images = [...(inspection.images || []), ...uploaded.map((r) => r.secure_url)];
    const updated = await inspection.save();

    res.status(200).json({ images: updated.images });
  } catch (err) {
    next(err);
  }
};

// Delete a single photo from an inspection
export const deleteInspectionImage = async (req, res, next) => {
  try {
    const query = scopedInspectionQuery(req, req.params.id);
    const inspection = query && (await Inspection.findOne(query));
    if (!inspection) return next(createError(404, "Inspection not found"));

    const { url } = req.body || {};
    if (!url || !(inspection.images || []).includes(url)) {
      return next(createError(400, "Image not found on this inspection"));
    }

    inspection.images = (inspection.images || []).filter((img) => img !== url);
    const updated = await inspection.save();

    const publicId = publicIdFromCloudinaryUrl(url);
    if (publicId) await destroyCloudinaryAsset(publicId);

    res.status(200).json({ images: updated.images });
  } catch (err) {
    next(err);
  }
};

export const updateInspection = async (req, res, next) => {
  try {
    const safeUpdate = {};
    for (const key of INSPECTION_SAFE_FIELDS) {
      if (key in req.body) safeUpdate[key] = req.body[key];
    }
    const query = scopedInspectionQuery(req, req.params.id);
    const updated = await Inspection.findOneAndUpdate(query, { $set: safeUpdate }, { new: true })
      .populate("property", "propertyName propertyCode")
      .populate("unit", "unitNumber property")
      .populate("tenant", "name phone")
      .lean();

    if (!updated) {
      return next(createError(404, "Inspection not found"));
    }

    emitToCompany(String(updated.business), "inspection:updated", updated);
    res.status(200).json(updated);
  } catch (error) {
    next(error);
  }
};

export const deleteInspection = async (req, res, next) => {
  try {
    const query = scopedInspectionQuery(req, req.params.id);
    const deleted = await Inspection.findOneAndDelete(query);

    if (!deleted) {
      return next(createError(404, "Inspection not found"));
    }

    emitToCompany(String(deleted.business), "inspection:deleted", { _id: deleted._id });
    res.status(200).json({ message: "Inspection deleted successfully" });
  } catch (error) {
    next(error);
  }
};

export const getInspectionStats = async (req, res, next) => {
  try {
    const business = resolveBusinessId(req);
    if (!business) {
      return next(createError(400, "Business context is required"));
    }

    if (!mongoose.Types.ObjectId.isValid(String(business))) {
      return next(createError(400, "Invalid business ID"));
    }
    const businessObjectId = new mongoose.Types.ObjectId(String(business));
    const [summary] = await Inspection.aggregate([
      { $match: { business: businessObjectId, ...propertyScopeMatch(await getPropertyScope(req)) } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          scheduled: {
            $sum: {
              $cond: [{ $eq: ["$status", "scheduled"] }, 1, 0],
            },
          },
          inProgress: {
            $sum: {
              $cond: [{ $eq: ["$status", "in_progress"] }, 1, 0],
            },
          },
          completed: {
            $sum: {
              $cond: [{ $eq: ["$status", "completed"] }, 1, 0],
            },
          },
          cancelled: {
            $sum: {
              $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0],
            },
          },
          totalIssues: { $sum: { $ifNull: ["$issuesFound", 0] } },
          averageScore: {
            $avg: {
              $cond: [{ $ifNull: ["$score", false] }, "$score", null],
            },
          },
        },
      },
    ]);

    res.status(200).json({
      total: Number(summary?.total || 0),
      scheduled: Number(summary?.scheduled || 0),
      inProgress: Number(summary?.inProgress || 0),
      completed: Number(summary?.completed || 0),
      cancelled: Number(summary?.cancelled || 0),
      totalIssues: Number(summary?.totalIssues || 0),
      averageScore: Number(summary?.averageScore || 0),
    });
  } catch (error) {
    next(error);
  }
};
