import CompanySettings from "../models/CompanySettings.js";
import Property from "../models/Property.js";
import Tenant from "../models/Tenant.js";
import Unit from "../models/Unit.js";
import TenantInvoice from "../models/TenantInvoice.js";
import { computeTenantDepositPositions, normalizeTenantDepositHolder } from "./tenantDepositService.js";

// The company-wide "who holds deposits" default (Operational Settings → Deposit Holder).
// Property values are "propertyManager" | "landlord"; tenant values are "Management Company" | "Landlord".

export const PROPERTY_HOLDERS = ["propertyManager", "landlord"];

export const normalizePropertyHolder = (value) =>
  String(value || "").trim().toLowerCase() === "landlord" ? "landlord" : "propertyManager";

export const toTenantHolder = (propertyHolder) =>
  normalizePropertyHolder(propertyHolder) === "landlord" ? "Landlord" : "Management Company";

const isLettingOnly = (letManage) => String(letManage || "").trim().toLowerCase() === "letting";

const CACHE_TTL_MS = 30 * 1000;
const cache = new Map();
export const clearDepositHolderDefaultCache = (businessId) => {
  if (businessId) cache.delete(String(businessId));
  else cache.clear();
};

export const getDepositHolderDefault = async (businessId) => {
  if (!businessId) return "propertyManager";
  const key = String(businessId);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const settings = await CompanySettings.findOne({ company: businessId }).select("depositHolderDefault").lean();
  const value = normalizePropertyHolder(settings?.depositHolderDefault);
  cache.set(key, { value, at: Date.now() });
  return value;
};

// What switching the company default to `holder` would change on existing records.
// A property follows the default unless it is pure Letting (always landlord).
// A tenant follows its primary unit's property. A tenant is left alone ("locked") when relabelling it
// would separate the label from money already handled under the old holder:
//   - a deposit balance still held (collected, not yet applied or refunded), or
//   - a live deposit invoice not fully paid (its receipts would post under the invoice's own holder).
export const planDepositHolderChange = async (businessId, holder) => {
  const target = normalizePropertyHolder(holder);

  const properties = await Property.find({ business: businessId })
    .select("_id propertyName propertyCode letManage depositHeldBy")
    .lean();
  const propertyHolder = new Map(
    properties.map((p) => [String(p._id), isLettingOnly(p.letManage) ? "landlord" : target])
  );
  const propertiesToUpdate = properties.filter(
    (p) => normalizePropertyHolder(p.depositHeldBy) !== propertyHolder.get(String(p._id))
  );

  const tenants = await Tenant.find({ business: businessId })
    .select("_id name tenantCode unit depositHeldBy status")
    .lean();
  const unitIds = [...new Set(tenants.map((t) => String(t.unit || "")).filter(Boolean))];
  const units = unitIds.length
    ? await Unit.find({ _id: { $in: unitIds }, business: businessId }).select("_id unitNumber property").lean()
    : [];
  const unitById = new Map(units.map((u) => [String(u._id), u]));

  const changing = [];
  tenants.forEach((t) => {
    const unit = unitById.get(String(t.unit || ""));
    const wanted = propertyHolder.get(String(unit?.property || "")) || target;
    const next = toTenantHolder(wanted);
    if (normalizeTenantDepositHolder(t.depositHeldBy) !== next) changing.push({ tenant: t, unit, next });
  });

  const changingIds = changing.map((row) => row.tenant._id);
  const [positions, openDepositInvoices] = await Promise.all([
    computeTenantDepositPositions(businessId, changingIds),
    changingIds.length
      ? TenantInvoice.find({
          business: businessId,
          tenant: { $in: changingIds },
          category: "DEPOSIT_CHARGE",
          status: { $in: ["pending", "partially_paid"] },
        }).select("tenant").lean()
      : [],
  ]);
  const hasOpenDepositInvoice = new Set(openDepositInvoices.map((inv) => String(inv.tenant)));

  const tenantsToUpdate = [];
  const lockedTenants = [];
  changing.forEach(({ tenant, unit, next }) => {
    const held = positions.get(String(tenant._id))?.available || 0;
    const openInvoice = hasOpenDepositInvoice.has(String(tenant._id));
    if (held > 0.009 || openInvoice) {
      lockedTenants.push({
        _id: tenant._id,
        name: tenant.name || "",
        tenantCode: tenant.tenantCode || "",
        unitNumber: unit?.unitNumber || "",
        currentHolder: normalizeTenantDepositHolder(tenant.depositHeldBy),
        depositHeld: held,
        reason: held > 0.009 ? "deposit_held" : "open_deposit_invoice",
      });
    } else {
      tenantsToUpdate.push({ _id: tenant._id, next });
    }
  });

  return { holder: target, propertiesToUpdate, tenantsToUpdate, lockedTenants };
};

export const summarizeDepositHolderPlan = (plan) => ({
  holder: plan.holder,
  propertiesToUpdate: plan.propertiesToUpdate.length,
  tenantsToUpdate: plan.tenantsToUpdate.length,
  lockedTenants: plan.lockedTenants,
});

export const applyDepositHolderPlan = async (businessId, plan) => {
  const propertyOps = plan.propertiesToUpdate.map((p) => ({
    updateOne: {
      filter: { _id: p._id, business: businessId },
      update: { $set: { depositHeldBy: isLettingOnly(p.letManage) ? "landlord" : plan.holder } },
    },
  }));
  const tenantOps = plan.tenantsToUpdate.map((t) => ({
    updateOne: { filter: { _id: t._id, business: businessId }, update: { $set: { depositHeldBy: t.next } } },
  }));
  if (propertyOps.length) await Property.bulkWrite(propertyOps, { ordered: false });
  if (tenantOps.length) await Tenant.bulkWrite(tenantOps, { ordered: false });
  return { propertiesUpdated: propertyOps.length, tenantsUpdated: tenantOps.length };
};
