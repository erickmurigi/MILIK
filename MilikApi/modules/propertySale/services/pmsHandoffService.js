import Unit from "../../../models/Unit.js";
import Property from "../../../models/Property.js";
import CompanySettings from "../../../models/CompanySettings.js";
import Lease from "../../../models/Lease.js";
import { createUnit } from "../../../controllers/propertyController/units.js";
import { createTenant } from "../../../controllers/propertyController/tenants.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { escapeRegex } from "./businessScope.js";
import SaleSettings from "../models/SaleSettings.js";
import SaleProject from "../models/SaleProject.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";

// Calls an Express-style controller `(req, res, next)` without an HTTP round trip — the same
// idiom already used in production by invokeMeterReadingAction (controllers/propertyController/
// meterReadings.js) and autoRentInvoicingService.js's systemReq, reused here so unit/tenant
// creation go through their one real source of validation instead of being duplicated.
const invokeController = (handler, req) =>
  new Promise((resolve, reject) => {
    let settled = false;
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) {
        if (!settled) { settled = true; resolve({ statusCode: this.statusCode || 200, payload }); }
        return this;
      },
    };
    const next = (err) => {
      if (!settled) { settled = true; reject(err || new Error("Internal controller call failed.")); }
    };
    Promise.resolve(handler(req, res, next)).catch((err) => {
      if (!settled) { settled = true; reject(err); }
    });
  });

const ensureUnitTypeRegistered = async (businessId, rawName) => {
  const name = String(rawName || "").trim() || "Sold Unit";
  const key = name.toLowerCase();
  const settings = await CompanySettings.findOne({ company: businessId }).select("unitTypes").lean();
  const exists = (settings?.unitTypes || []).some((t) => String(t?.name || "").trim().toLowerCase() === key);
  if (!exists) {
    await CompanySettings.updateOne(
      { company: businessId },
      { $push: { unitTypes: { name, isActive: true } } },
      { upsert: true }
    );
  }
  return name;
};

// Runs after closeDeal's GL posting has already succeeded — never throws into the caller;
// closeDeal treats this as a best-effort side effect, same shape as its push-notification step.
export const handlePmsHandoffOnDealClose = async ({ business, deal }) => {
  const systemReq = { user: { isSystemAdmin: true, company: business }, body: {}, params: {} };

  const settings = await SaleSettings.findOne({ business }).select("pmsHandoffEnabled").lean();
  if (!settings?.pmsHandoffEnabled) return;

  const listing = await SaleListing.findById(deal.listing)
    .select("project unitNumber propertyType pmsTenant title").lean();
  if (!listing || listing.pmsTenant || !listing.project) return;

  const project = await SaleProject.findOne({ _id: listing.project, business }).select("pmsProperty").lean();
  if (!project?.pmsProperty) return; // not linked by an admin yet — nothing to do

  const property = await Property.findOne({ _id: project.pmsProperty, business }).select("_id").lean();
  if (!property) return;

  const unitNumber = String(listing.unitNumber || "").trim();
  if (!unitNumber) {
    await logAuditEvent({
      req: systemReq, company: business, action: "deals.pmsHandoffFailed", category: "propertySale",
      severity: "important", targetType: "SaleDeal", targetId: deal._id, targetName: deal.dealNumber,
      message: `PMS handoff skipped for deal ${deal.dealNumber}: listing has no unit number`,
    }).catch(() => {});
    return;
  }

  let unit = await Unit.findOne({
    business, property: property._id,
    unitNumber: new RegExp(`^${escapeRegex(unitNumber)}$`, "i"),
  });

  if (!unit) {
    const unitType = await ensureUnitTypeRegistered(business, listing.propertyType);
    const { statusCode, payload } = await invokeController(createUnit, {
      ...systemReq,
      body: { property: String(property._id), unitNumber, unitType, rent: 0, deposit: 0 },
    });
    if (statusCode >= 400) throw new Error(payload?.message || "Failed to create PMS unit for handoff");
    unit = await Unit.findById(payload._id);
  } else if (!["vacant", "occupied"].includes(unit.status)) {
    await logAuditEvent({
      req: systemReq, company: business, action: "deals.pmsHandoffFailed", category: "propertySale",
      severity: "important", targetType: "Unit", targetId: unit._id, targetName: unit.unitNumber,
      message: `PMS handoff skipped for deal ${deal.dealNumber}: unit ${unit.unitNumber} is ${unit.status}, not vacant`,
    }).catch(() => {});
    return;
  }

  const buyer = await SaleBuyer.findOne({ _id: deal.buyer, business }).select("fullName phone email idNumber").lean();
  if (!buyer) return;

  const { statusCode, payload } = await invokeController(createTenant, {
    ...systemReq,
    body: {
      unit: String(unit._id),
      leaseType: "at_will",
      rent: 0,
      depositAmount: 0,
      name: buyer.fullName,
      phone: buyer.phone || "",
      email: buyer.email || "",
      idNumber: buyer.idNumber || "",
      moveInDate: deal.actualClosingDate || new Date(),
    },
  });
  if (statusCode >= 400) throw new Error(payload?.message || "Failed to create PMS tenant for handoff");

  const tenantId = payload?.data?._id;

  // createTenant always upserts an active Lease for every occupied unit (rent auto-invoicing keys
  // off Lease.status === "active", not the tenant's own rent field) — this buyer owes no rent, so
  // end that lease immediately rather than let a KES 0 rent invoice generate every month.
  await Lease.updateMany(
    { business, tenant: tenantId, unit: unit._id, status: "active" },
    {
      status: "terminated",
      terminatedAt: new Date(),
      terminationReason: "No rent due — owner occupies this unit (Property Sales handoff)",
    }
  );

  await SaleListing.findByIdAndUpdate(listing._id, { pmsTenant: tenantId });

  await logAuditEvent({
    req: systemReq, company: business, action: "deals.pmsHandoff", category: "propertySale",
    severity: "important", targetType: "SaleDeal", targetId: deal._id, targetName: deal.dealNumber,
    message: `Linked deal ${deal.dealNumber} to PMS unit ${unit.unitNumber} and tenant ${tenantId}`,
    metadata: { unit: unit._id, tenant: tenantId },
  }).catch(() => {});
};
