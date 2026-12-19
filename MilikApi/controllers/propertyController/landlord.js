import mongoose from "mongoose";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { getLastSentByRecord } from "../../utils/recordSendLookup.js";
import { escapeRegex } from "../../utils/escapeRegex.js";
import Landlord from "../../models/Landlord.js";
import Property from "../../models/Property.js";
import Company from "../../models/Company.js";
import ProcessedStatement from "../../models/ProcessedStatement.js";
import Unit from "../../models/Unit.js";
import { resolveAuditActorUserId } from "../../utils/systemActor.js";
import { resolveBusinessId } from "../../utils/requestContext.js";
import { parsePagination } from "../../utils/pagination.js";
import { createError } from "../../utils/error.js";
import { sendLandlordPortalInviteEmail } from "../../utils/landlordPortalMailer.js";
import { resolvePhone, toKenyanMobile } from "../../utils/phone.js";
import { getPropertyScope, getScopedLandlordIds, propertyScopeMatch } from "../../utils/propertyScope.js";

// Generate unique landlord code within a company
const generateLandlordCode = async (companyId) => {
  const result = await Landlord.aggregate([
    { $match: { company: new mongoose.Types.ObjectId(String(companyId)), landlordCode: { $regex: /^LL\d+$/ } } },
    { $addFields: { codeNum: { $toInt: { $substr: ["$landlordCode", 2, -1] } } } },
    { $group: { _id: null, maxNum: { $max: "$codeNum" } } },
  ]);
  const next = (result[0]?.maxNum ?? 0) + 1;
  return `LL${String(next).padStart(3, "0")}`;
};

const normalizeString = (value) => (typeof value === "string" ? value.trim() : value);

const normalizeEmail = (value) =>
  typeof value === "string" ? value.trim().toLowerCase() : value;

// Returns true if a value is a placeholder that should be treated as absent.
// Covers "-", "--", "n/a", "none", empty string, null, undefined.
const isPlaceholder = (value) => {
  if (value === null || value === undefined) return true;
  const s = String(value).trim().toLowerCase();
  return s === "" || s === "-" || s === "--" || s === "n/a" || s === "na" || s === "none";
};

// Normalise an import field: if the trimmed value is a placeholder, return null.
// For email, also lowercase.
const normalizeImportField = (value) => {
  const trimmed = typeof value === "string" ? value.trim() : value;
  if (isPlaceholder(trimmed)) return null;
  return trimmed;
};

const normalizeImportEmail = (value) => {
  const trimmed = typeof value === "string" ? value.trim().toLowerCase() : value;
  if (isPlaceholder(trimmed)) return null;
  return trimmed;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Kenyan mobile, stored as 0XXXXXXXXX — the shared rule in utils/phone.js (toKenyanMobile / resolvePhone).
// A placeholder ("-", blank, omitted, etc. — see isPlaceholder) means the landlord has no
// phone on record, the same as every other optional identifier field in this file. It is
// stored as an empty phone. Only a non-placeholder value that still fails to parse as a
// real Kenyan mobile number is rejected.
const resolveLandlordPhone = (raw) => resolvePhone(raw);
const EMAIL_REQUIRED_ERROR = "Email is required. Enter - if the landlord has no email.";
const EMAIL_INVALID_ERROR = "Enter a valid email address, or - if there is none.";

// Returns { value } where value is the stored email (null for "-"), or { error }.
const resolveLandlordEmail = (raw) => {
  const trimmed = normalizeString(raw) || "";
  if (!trimmed) return { error: EMAIL_REQUIRED_ERROR };
  if (trimmed === "-") return { value: null };
  const email = normalizeEmail(trimmed);
  return EMAIL_PATTERN.test(email) ? { value: email } : { error: EMAIL_INVALID_ERROR };
};

const BANK_FIELDS = ["bankName", "branchName", "accountName", "accountNumber"];

const authorizeLandlordAccess = (req, landlord) => {
  if (!landlord) {
    return { allowed: false, status: 404, message: "Landlord not found" };
  }

  if (req.user?.isSystemAdmin) {
    return { allowed: true };
  }

  const companyId = resolveBusinessId(req);
  if (!companyId || String(landlord.company) !== String(companyId)) {
    return {
      allowed: false,
      status: 403,
      message: "Not authorized to access this landlord",
    };
  }

  return { allowed: true };
};

export const buildLandlordPropertyMatch = (landlord) => ({
  business: landlord.company,
  $or: [
    { "landlords.landlordId": landlord._id },
    { "landlords.name": landlord.landlordName },
  ],
});

const syncLinkedPropertyLandlordSnapshots = async ({
  companyId,
  landlordId,
  previousName,
  nextName,
  nextContact,
}) => {
  if (!companyId || !landlordId) return;

  await Property.updateMany(
    { business: companyId, "landlords.landlordId": landlordId },
    { $set: { "landlords.$[entry].name": nextName, "landlords.$[entry].contact": nextContact, "landlords.$[entry].landlordId": landlordId } },
    { arrayFilters: [{ "entry.landlordId": landlordId }] }
  );

  if (previousName) {
    await Property.updateMany(
      { business: companyId, "landlords.name": previousName, "landlords.landlordId": { $exists: false } },
      { $set: { "landlords.$[entry].name": nextName, "landlords.$[entry].contact": nextContact, "landlords.$[entry].landlordId": landlordId } },
      { arrayFilters: [{ "entry.name": previousName, "entry.landlordId": { $exists: false } }] }
    );
  }
};

// Create landlord
export const createLandlord = async (req, res, next) => {
  try {
    const companyId = resolveBusinessId(req);

    if (!companyId) {
      return next(createError(400, "Company context is required. Please ensure you are logged in with a company account."));
    }

    // Name is checked before any other field validation so the most fundamental
    // missing field is always what the caller sees first (e.g. submitting a
    // completely empty form reports a missing name, not a missing email).
    const landlordNameValue = normalizeString(req.body.landlordName);
    if (!landlordNameValue) {
      return next(createError(400, "Landlord name is required"));
    }

    const regIdValue = isPlaceholder(req.body.regId) ? null : normalizeString(req.body.regId);
    const idNumberValue = isPlaceholder(req.body.idNumber) ? null : (normalizeString(req.body.idNumber) || regIdValue);
    const emailResult = resolveLandlordEmail(req.body.email);
    if (emailResult.error) return next(createError(400, emailResult.error));
    const emailValue = emailResult.value;
    const taxPinValue = isPlaceholder(req.body.taxPin) ? null : normalizeString(req.body.taxPin);
    const landlordTypeValue = normalizeString(req.body.landlordType) || "Individual";
    const phoneResult = resolveLandlordPhone(req.body.phoneNumber);
    if (phoneResult.error) return next(createError(400, phoneResult.error));
    const phoneNumberValue = phoneResult.value;
    const mobileNumberValue = normalizeString(req.body.mobileNumber) ? toKenyanMobile(req.body.mobileNumber) : "";
    if (normalizeString(req.body.mobileNumber) && !mobileNumberValue) {
      return next(createError(400, "Enter a valid M-Pesa number, e.g. 0712 345 678"));
    }
    const bankDetails = Object.fromEntries(BANK_FIELDS.map((field) => [field, normalizeString(req.body[field]) || ""]));
    const postalAddressValue = normalizeString(req.body.postalAddress) || "";
    const locationValue = normalizeString(req.body.location) || "";
    const statusValue = normalizeString(req.body.status) || "Active";
    const portalAccessValue = normalizeString(req.body.portalAccess) || "Disabled";

    let landlordCode = normalizeString(req.body.landlordCode);
    if (!landlordCode) {
      landlordCode = await generateLandlordCode(companyId);
    }

    const duplicateQuery = {
      company: companyId,
      $or: [{ landlordCode }],
    };

    // Only check real (non-placeholder) values for uniqueness
    if (regIdValue) duplicateQuery.$or.push({ regId: regIdValue });
    if (idNumberValue) duplicateQuery.$or.push({ idNumber: idNumberValue });
    if (emailValue) duplicateQuery.$or.push({ email: emailValue });

    const [existingLandlord, createdById] = await Promise.all([
      Landlord.findOne(duplicateQuery).lean(),
      resolveAuditActorUserId({
        req,
        businessId: companyId,
        fallbackErrorMessage: "No valid company user could be resolved for landlord creation.",
      }),
    ]);

    if (existingLandlord) {
      if (existingLandlord.landlordCode === landlordCode) {
        return next(createError(400, "Landlord code already exists. Please use a different code."));
      }

      if (
        (regIdValue && existingLandlord.regId === regIdValue) ||
        (idNumberValue && existingLandlord.idNumber === idNumberValue)
      ) {
        return next(createError(400, "Reg/ID number already exists. Please use a different Reg/ID number."));
      }

      if (existingLandlord.email === emailValue) {
        return next(createError(400, "Email already exists. Please use a different email."));
      }
    }

    const newLandlord = new Landlord({
      landlordCode,
      landlordName: landlordNameValue,
      landlordType: landlordTypeValue,
      regId: regIdValue,
      idNumber: idNumberValue,
      taxPin: taxPinValue,
      email: emailValue,
      phoneNumber: phoneNumberValue,
      postalAddress: postalAddressValue,
      location: locationValue,
      mobileNumber: mobileNumberValue,
      ...bankDetails,
      status: statusValue,
      portalAccess: portalAccessValue,
      company: companyId,
      createdBy: createdById,
    });

    const savedLandlord = await newLandlord.save();

    res.status(201).json({
      success: true,
      data: savedLandlord,
      message: "Landlord created successfully",
    });
  } catch (err) {
    if (err?.code === 11000) {
      const duplicateField = Object.keys(err.keyPattern || {})[0] || "field";

      if (duplicateField === "landlordCode") {
        return next(createError(400, "Landlord code already exists. Please use a different code."));
      }

      if (duplicateField === "idNumber" || duplicateField === "regId") {
        return next(createError(400, "Reg/ID number already exists. Please use a different Reg/ID number."));
      }

      if (duplicateField === "email") {
        return next(createError(400, "Email already exists. Please use a different email."));
      }

      return next(createError(400, `Duplicate value for ${duplicateField}. Please use a different value.`));
    }

    if (err?.name === "ValidationError") {
      return next(createError(400, Object.values(err.errors).map((e) => e.message).join("; ")));
    }

    next(err);
  }
};

// Get all landlords
export const getLandlords = async (req, res, next) => {
  try {
    const { search: rawSearch, status, portal, location } = req.query;
    const search = escapeRegex(rawSearch);
    const companyId = resolveBusinessId(req);

    const query = {};
    if (companyId) query.company = companyId;
    if (status) query.status = status;

    if (portal && ["Enabled", "Disabled"].includes(portal)) {
      query.portalAccess = portal;
    }

    if (location && location.trim()) {
      query.location = { $regex: escapeRegex(location), $options: "i" };
    }

    if (search) {
      query.$or = [
        { landlordName: { $regex: search, $options: "i" } },
        { landlordCode: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
        { phoneNumber: { $regex: search, $options: "i" } },
        { regId: { $regex: search, $options: "i" } },
        { taxPin: { $regex: search, $options: "i" } },
      ];
    }

    const { page: pageNum, limit: limitNum, skip } = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });

    // Property-level access: only landlords owning at least one of the caller's properties, and their
    // property counts / statement balances on those properties only.
    const [propertyScope, scopedLandlordIds] = await Promise.all([getPropertyScope(req), getScopedLandlordIds(req)]);
    if (scopedLandlordIds !== null) query._id = { $in: scopedLandlordIds };

    // Picker view (report filters, dropdowns): names only, no balances/counts/SMS aggregates.
    if (req.query.view === "picker") {
      const [rows, pickerTotal] = await Promise.all([
        Landlord.find(query).select("_id landlordName landlordCode status").sort({ landlordName: 1 }).skip(skip).limit(limitNum).lean(),
        Landlord.countDocuments(query),
      ]);
      return res.status(200).json({ success: true, data: rows, total: pickerTotal, page: pageNum, pages: Math.ceil(pickerTotal / limitNum) });
    }

    const [landlords, total] = await Promise.all([
      Landlord.find(query)
        .populate("company", "companyName")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Landlord.countDocuments(query),
    ]);

    if (!landlords.length) {
      return res.status(200).json({ success: true, data: [], total, page: pageNum, pages: Math.ceil(total / limitNum) });
    }

    const businessId = new mongoose.Types.ObjectId(
      String(companyId || landlords[0]?.company?._id || landlords[0]?.company)
    );
    const landlordIds = landlords.map((l) => l._id);

    const baseMatch = { business: businessId, landlord: { $in: landlordIds }, ...propertyScopeMatch(propertyScope) };

    // property counts, open statement balances and last SMS/email dates in one parallel round
    const [propertyCountRows, statementRows, lastSmsByLandlord] = await Promise.all([
      Property.aggregate([
        { $match: { business: businessId, ...propertyScopeMatch(propertyScope, "_id") } },
        { $unwind: "$landlords" },
        { $match: { "landlords.landlordId": { $in: landlordIds } } },
        { $group: {
          _id: { landlordId: "$landlords.landlordId", status: "$status" },
          count: { $sum: 1 },
        }},
      ]),
      ProcessedStatement.aggregate([
        {
          $match: {
            ...baseMatch,
            status: { $ne: "reversed" },
            isNegativeStatement: { $ne: true },
            balanceDue: { $gt: 0 },
          },
        },
        { $group: { _id: "$landlord", balance: { $sum: "$balanceDue" } } },
      ]),
      getLastSentByRecord({ businessId, contextTypes: ["landlord_bulk"], recordIds: landlordIds }),
    ]);

    const activeCounts = new Map();
    const archivedCounts = new Map();

    for (const row of propertyCountRows) {
      const lid = String(row._id.landlordId);
      const map = row._id.status === "archived" ? archivedCounts : activeCounts;
      map.set(lid, (map.get(lid) || 0) + row.count);
    }

    const balanceByLandlord = new Map(statementRows.map((r) => [String(r._id), Number(r.balance || 0)]));

    const landlordsWithCounts = landlords.map((landlord) => {
      const lid = String(landlord._id);
      return {
        ...landlord,
        activeProperties: activeCounts.get(lid) || 0,
        archivedProperties: archivedCounts.get(lid) || 0,
        balance: balanceByLandlord.get(lid) || 0,
      };
    });

    const dataWithSms = landlordsWithCounts.map((l) => ({ ...l, lastSmsAt: lastSmsByLandlord.get(String(l._id))?.sms || null, lastEmailAt: lastSmsByLandlord.get(String(l._id))?.email || null }));

    return res.status(200).json({
      success: true,
      data: dataWithSms,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (err) {
    next(err);
  }
};

// Get single landlord
export const getLandlord = async (req, res, next) => {
  try {
    const landlord = await Landlord.findById(req.params.id)
      .populate("company", "companyName")
      .populate("createdBy", "surname otherNames email")
      .lean();

    const access = authorizeLandlordAccess(req, landlord);
    if (!access.allowed) {
      return next(createError(access.status, access.message));
    }

    res.status(200).json({
      success: true,
      data: landlord,
    });
  } catch (err) {
    next(err);
  }
};

// Update landlord
export const updateLandlord = async (req, res, next) => {
  try {
    const existingLandlord = await Landlord.findById(req.params.id).lean();

    const access = authorizeLandlordAccess(req, existingLandlord);
    if (!access.allowed) {
      return next(createError(access.status, access.message.replace("access", "update")));
    }

    const {
      landlordCode,
      company,
      createdBy,
      _id,
      createdAt,
      updatedAt,
      // Portal credentials are only ever written by sendPortalInvite (hashed, audited,
      // emailed) — never accept them from a generic edit-form body.
      portalPassword,
      portalLastLogin,
      ...updateData
    } = req.body;

    if (updateData.regId !== undefined) {
      updateData.regId = isPlaceholder(updateData.regId) ? null : normalizeString(updateData.regId);
      updateData.idNumber = updateData.regId;
    } else if (updateData.idNumber !== undefined) {
      updateData.idNumber = isPlaceholder(updateData.idNumber) ? null : normalizeString(updateData.idNumber);
    }

    if (updateData.email !== undefined) {
      const emailResult = resolveLandlordEmail(updateData.email);
      if (emailResult.error) return next(createError(400, emailResult.error));
      updateData.email = emailResult.value;
    }

    if (updateData.phoneNumber !== undefined) {
      const phoneResult = resolveLandlordPhone(updateData.phoneNumber);
      if (phoneResult.error) return next(createError(400, phoneResult.error));
      updateData.phoneNumber = phoneResult.value;
    }

    if (updateData.mobileNumber !== undefined) {
      const raw = normalizeString(updateData.mobileNumber) || "";
      const mobile = raw ? toKenyanMobile(raw) : "";
      if (raw && !mobile) return next(createError(400, "Enter a valid M-Pesa number, e.g. 0712 345 678"));
      updateData.mobileNumber = mobile;
    }

    for (const field of BANK_FIELDS) {
      if (updateData[field] !== undefined) updateData[field] = normalizeString(updateData[field]) || "";
    }

    if (updateData.landlordName !== undefined) {
      updateData.landlordName = normalizeString(updateData.landlordName);
    }

    if (updateData.landlordType !== undefined) {
      updateData.landlordType = normalizeString(updateData.landlordType);
    }

    if (updateData.taxPin !== undefined) {
      updateData.taxPin = isPlaceholder(updateData.taxPin) ? null : normalizeString(updateData.taxPin);
    }

    if (updateData.postalAddress !== undefined) {
      updateData.postalAddress = normalizeString(updateData.postalAddress);
    }

    if (updateData.location !== undefined) {
      updateData.location = normalizeString(updateData.location);
    }

    if (updateData.status !== undefined) {
      updateData.status = normalizeString(updateData.status);
    }

    if (updateData.portalAccess !== undefined) {
      updateData.portalAccess = normalizeString(updateData.portalAccess);
    }

    const duplicateQuery = {
      company: existingLandlord.company,
      _id: { $ne: existingLandlord._id },
      $or: [],
    };

    if (updateData.regId) duplicateQuery.$or.push({ regId: updateData.regId });
    if (updateData.idNumber) duplicateQuery.$or.push({ idNumber: updateData.idNumber });
    if (updateData.email) duplicateQuery.$or.push({ email: updateData.email });

    if (duplicateQuery.$or.length > 0) {
      const duplicate = await Landlord.findOne(duplicateQuery).lean();

      if (duplicate) {
        if (
          (updateData.regId && duplicate.regId === updateData.regId) ||
          (updateData.idNumber && duplicate.idNumber === updateData.idNumber)
        ) {
          return next(createError(400, "Reg/ID number already exists. Please use a different Reg/ID number."));
        }

        if (updateData.email && duplicate.email === updateData.email) {
          return next(createError(400, "Email already exists. Please use a different email."));
        }
      }
    }

    const previousLandlordName = existingLandlord.landlordName;
    const updatedLandlord = await Landlord.findByIdAndUpdate(
      req.params.id,
      { $set: updateData },
      { new: true, runValidators: true }
    ).populate("company", "companyName").lean();

    if (
      updatedLandlord &&
      (
        updateData.landlordName !== undefined ||
        updateData.email !== undefined ||
        updateData.phoneNumber !== undefined
      )
    ) {
      await syncLinkedPropertyLandlordSnapshots({
        companyId: existingLandlord.company,
        landlordId: updatedLandlord._id,
        previousName: previousLandlordName,
        nextName: updatedLandlord.landlordName,
        nextContact: updatedLandlord.email || updatedLandlord.phoneNumber || "",
      });
    }

    res.status(200).json({
      success: true,
      data: updatedLandlord,
      message: "Landlord updated successfully",
    });
  } catch (err) {
    if (err?.code === 11000) {
      const duplicateField = Object.keys(err.keyPattern || {})[0] || "field";

      if (duplicateField === "idNumber" || duplicateField === "regId") {
        return next(createError(400, "Reg/ID number already exists. Please use a different Reg/ID number."));
      }

      if (duplicateField === "email") {
        return next(createError(400, "Email already exists. Please use a different email."));
      }

      return next(createError(400, `Duplicate value for ${duplicateField}. Please use a different value.`));
    }

    if (err?.name === "ValidationError") {
      return next(createError(400, Object.values(err.errors).map((e) => e.message).join("; ")));
    }

    next(err);
  }
};

// Delete landlord
export const deleteLandlord = async (req, res, next) => {
  try {
    const landlordId = req.params.id;
    const landlord = await Landlord.findById(landlordId).lean();

    const access = authorizeLandlordAccess(req, landlord);
    if (!access.allowed) {
      return next(createError(access.status, access.message.replace("access", "delete")));
    }

    const properties = await Property.countDocuments({
      business: landlord.company,
      $or: [
        { "landlords.landlordId": landlordId },
        { "landlords.name": landlord.landlordName },
      ],
    });

    if (properties > 0) {
      return next(createError(400, `Cannot delete landlord with ${properties} existing properties`));
    }

    const deletedLandlord = await Landlord.findOneAndDelete({
      _id: landlordId,
      company: landlord.company,
    });

    if (!deletedLandlord) {
      return next(createError(404, "Landlord not found"));
    }

    res.status(200).json({
      success: true,
      message: "Landlord deleted successfully",
      data: deletedLandlord,
    });
  } catch (err) {
    next(err);
  }
};

// Get landlord dashboard stats
export const getLandlordStats = async (req, res, next) => {
  try {
    const landlordId = req.params.id;
    const landlord = await Landlord.findById(landlordId).lean();

    const access = authorizeLandlordAccess(req, landlord);
    if (!access.allowed) {
      return next(createError(access.status, access.message));
    }

    const propertyQuery = { ...buildLandlordPropertyMatch(landlord), ...propertyScopeMatch(await getPropertyScope(req), "_id") };

    const properties = await Property.find(propertyQuery).select("_id status").limit(2000).lean();
    const propertyIds = properties.map((p) => p._id);

    const totalProperties = properties.length;
    const activeProperties = properties.filter((p) => p.status !== "archived").length;
    const archivedProperties = properties.filter((p) => p.status === "archived").length;

    const unitBaseQuery = {
      business: landlord.company,
      property: { $in: propertyIds },
    };

    const [totalUnits, occupiedUnits, vacantUnits] = propertyIds.length
      ? await Promise.all([
          Unit.countDocuments(unitBaseQuery),
          Unit.countDocuments({ ...unitBaseQuery, status: "occupied" }),
          Unit.countDocuments({ ...unitBaseQuery, status: "vacant" }),
        ])
      : [0, 0, 0];

    res.status(200).json({
      success: true,
      data: {
        totalProperties,
        activeProperties,
        archivedProperties,
        totalUnits,
        occupiedUnits,
        vacantUnits,
        occupancyRate:
          totalUnits > 0 ? Number(((occupiedUnits / totalUnits) * 100).toFixed(2)) : 0,
      },
    });
  } catch (err) {
    next(err);
  }
};

// Bulk import landlords from Excel
export const bulkImportLandlords = async (req, res, next) => {
  try {
    const { landlords } = req.body;
    const companyId = resolveBusinessId(req);

    if (!Array.isArray(landlords) || landlords.length === 0) {
      return next(createError(400, "No landlords provided for import"));
    }

    if (landlords.length > 1000) {
      return next(createError(400, "Maximum 1000 landlords allowed per import"));
    }

    if (!companyId) {
      return next(createError(400, "Company context is required"));
    }

    const createdById = await resolveAuditActorUserId({
      req,
      businessId: companyId,
      fallbackErrorMessage: "No valid company user could be resolved for landlord import.",
    });

    const normalizedLandlords = landlords.map((item) => {
      const regIdRaw = normalizeImportField(item.regId);
      const idNumberRaw = normalizeImportField(item.idNumber) || regIdRaw;
      // Same rules as the create form: phone must be a valid Kenyan mobile, email is required
      // unless it is "-" (no email), and the optional M-Pesa number must be valid when given.
      const emailResult = resolveLandlordEmail(item.email);
      const phoneResult = resolveLandlordPhone(item.phoneNumber);
      const phone = phoneResult.value ?? null;
      const rawMobile = normalizeString(item.mobileNumber) || "";
      const mobile = rawMobile ? toKenyanMobile(rawMobile) : "";
      let validationError = null;
      if (emailResult.error) validationError = emailResult.error;
      else if (phoneResult.error) validationError = phoneResult.error;
      else if (rawMobile && !mobile) validationError = "Enter a valid M-Pesa number, e.g. 0712 345 678";
      return {
        landlordName: normalizeString(item.landlordName),
        landlordType: normalizeString(item.landlordType) || "Individual",
        regId: regIdRaw,
        idNumber: idNumberRaw,
        taxPin: normalizeImportField(item.taxPin),
        email: emailResult.value ?? "",
        phoneNumber: phone,
        mobileNumber: mobile,
        ...Object.fromEntries(BANK_FIELDS.map((field) => [field, normalizeString(item[field]) || ""])),
        postalAddress: normalizeString(item.postalAddress) || "",
        location: normalizeString(item.location) || "",
        status: normalizeString(item.status) || "Active",
        portalAccess: "Disabled",
        validationError,
      };
    });

    // Only query the DB for real (non-placeholder) values to detect duplicates.
    const emails = normalizedLandlords.map((l) => l.email).filter(Boolean);
    const regIds = normalizedLandlords.map((l) => l.regId).filter(Boolean);
    const idNumbers = normalizedLandlords.map((l) => l.idNumber).filter(Boolean);

    const [existingLandlords, codeResult] = await Promise.all([
      Landlord.find({
        company: companyId,
        ...(emails.length || regIds.length || idNumbers.length
          ? {
              $or: [
                ...(emails.length ? [{ email: { $in: emails } }] : []),
                ...(regIds.length ? [{ regId: { $in: regIds } }] : []),
                ...(idNumbers.length ? [{ idNumber: { $in: idNumbers } }] : []),
              ],
            }
          : { _id: null }), // No real values to check — skip DB query result
      }).select("email regId idNumber landlordCode").lean(),
      Landlord.aggregate([
        { $match: { company: new mongoose.Types.ObjectId(String(companyId)), landlordCode: { $regex: /^LL\d+$/ } } },
        { $addFields: { codeNum: { $toInt: { $substr: ["$landlordCode", 2, -1] } } } },
        { $group: { _id: null, maxNum: { $max: "$codeNum" } } },
      ]),
    ]);

    const existingEmails = new Set(existingLandlords.map((l) => l.email).filter(Boolean));
    const existingRegIds = new Set(existingLandlords.map((l) => l.regId).filter(Boolean));
    const existingIdNumbers = new Set(existingLandlords.map((l) => l.idNumber).filter(Boolean));

    const results = {
      successful: [],
      failed: [],
      totalProcessed: 0,
    };
    let nextCodeNum = (codeResult[0]?.maxNum ?? 0) + 1;

    const toInsert = [];

    for (const landlordData of normalizedLandlords) {
      results.totalProcessed++;

      if (!landlordData.landlordName) {
        results.failed.push({
          landlord: landlordData.landlordName || "",
          error: "Landlord Name is required",
        });
        continue;
      }

      if (landlordData.validationError) {
        results.failed.push({ landlord: landlordData.landlordName, error: landlordData.validationError });
        continue;
      }

      if (landlordData.email && existingEmails.has(landlordData.email)) {
        results.failed.push({
          landlord: landlordData.landlordName,
          error: `Email ${landlordData.email} already exists`,
        });
        continue;
      }

      if (
        (landlordData.regId && existingRegIds.has(landlordData.regId)) ||
        (landlordData.idNumber && existingIdNumbers.has(landlordData.idNumber))
      ) {
        results.failed.push({
          landlord: landlordData.landlordName,
          error: `Reg/ID Number ${landlordData.regId || landlordData.idNumber} already exists`,
        });
        continue;
      }

      const landlordCode = `LL${String(nextCodeNum++).padStart(3, "0")}`;

      // Track in sets so within-batch duplicates are caught on subsequent rows
      if (landlordData.email) existingEmails.add(landlordData.email);
      if (landlordData.regId) existingRegIds.add(landlordData.regId);
      if (landlordData.idNumber) existingIdNumbers.add(landlordData.idNumber);

      toInsert.push({
        landlordCode,
        landlordName: landlordData.landlordName,
        landlordType: landlordData.landlordType,
        regId: landlordData.regId,
        idNumber: landlordData.idNumber,
        taxPin: landlordData.taxPin,
        email: landlordData.email || "",
        phoneNumber: landlordData.phoneNumber,
        mobileNumber: landlordData.mobileNumber,
        ...Object.fromEntries(BANK_FIELDS.map((field) => [field, landlordData[field]])),
        postalAddress: landlordData.postalAddress,
        location: landlordData.location,
        status: landlordData.status,
        portalAccess: landlordData.portalAccess,
        company: companyId,
        createdBy: createdById,
      });
    }

    if (toInsert.length > 0) {
      try {
        const inserted = await Landlord.insertMany(toInsert, { ordered: false });
        results.successful = inserted.map((doc) => ({ landlord: doc.landlordName, code: doc.landlordCode }));
      } catch (bulkErr) {
        const writeErrors = bulkErr.writeErrors || [];
        const failedIndexes = new Map(writeErrors.map((e) => [e.index, e.errmsg || e.message || "Insert failed"]));
        toInsert.forEach((doc, idx) => {
          if (failedIndexes.has(idx)) {
            results.failed.push({ landlord: doc.landlordName, error: failedIndexes.get(idx) });
          } else {
            results.successful.push({ landlord: doc.landlordName, code: doc.landlordCode });
          }
        });
      }
    }

    // Fix 2: Accurately reflect overall success/failure in the response.
    // success=false when ALL rows failed; success=true otherwise (including partial).
    const allFailed = results.successful.length === 0 && results.failed.length > 0;
    res.status(200).json({
      success: !allFailed,
      message: `Import completed: ${results.successful.length} successful, ${results.failed.length} failed`,
      data: results,
    });
  } catch (err) {
    next(err);
  }
};

// Higher-entropy than utils/onboardingAccess.js's buildTemporaryPassword (email-localPart +
// 3-digit number — fine for the original staff-onboarding email, which only a company
// insider ever receives, but the landlord portal is reachable by an external, non-staff
// party and the password itself is what gates it, so it's generated independently here).
// Unambiguous alphabet (no 0/O/1/l/I) since a landlord is meant to read and retype this.
const PORTAL_PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const buildLandlordPortalTemporaryPassword = () => {
  const bytes = crypto.randomBytes(14);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += PORTAL_PASSWORD_ALPHABET[bytes[i] % PORTAL_PASSWORD_ALPHABET.length];
  return out;
};

// One endpoint for both first invite and reset — always regenerates a temp password,
// emails it, and (re)enables portalAccess. Disabling access alone goes through the
// generic updateLandlord endpoint (portalAccess is already a whitelisted field there).
export const sendPortalInvite = async (req, res, next) => {
  try {
    const landlord = await Landlord.findById(req.params.id);
    const access = authorizeLandlordAccess(req, landlord);
    if (!access.allowed) return next(createError(access.status, access.message));

    if (!landlord.email) {
      return next(createError(400, "This landlord has no email on file — add one before inviting them to the portal."));
    }

    const company = await Company.findById(landlord.company).select("companyName companyCode").lean();
    if (!company) return next(createError(404, "Company not found"));

    const temporaryPassword = buildLandlordPortalTemporaryPassword();
    // updateOne, not landlord.save() — a full-document save re-validates every required
    // field on the record, so a legacy landlord with any unrelated data quirk would fail
    // this entirely unrelated password reset with a confusing validation error.
    await Landlord.updateOne(
      { _id: landlord._id },
      { $set: { portalPassword: await bcrypt.hash(temporaryPassword, 10), portalAccess: "Enabled" } }
    );

    const mailResult = await sendLandlordPortalInviteEmail({ landlord, company, temporaryPassword });

    res.status(200).json({
      success: true,
      message: mailResult.sent
        ? `Portal invite sent to ${landlord.email}`
        : "Portal access enabled, but the invite email failed to send.",
      data: { emailSent: mailResult.sent, ...(mailResult.sent ? {} : { temporaryPassword }) },
    });
  } catch (err) {
    next(err);
  }
};
