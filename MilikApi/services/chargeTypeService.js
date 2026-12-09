// Company charge types (Settings → Charge Types): service charge, parking, insurance, admin fees...
//
// A charge type is billed as an OTHER_CHARGE invoice (or debit note) tagged billItemKey "charge:<code>".
// Everything that decides how such a charge behaves is read from here, on the server, whichever path
// raised it (auto billing, manual booking, debit notes), so the browser can never relabel whose money
// it is:
//   - owner      → metadata.chargeOwner, which the existing seams already honour: who gets the money
//                  when paid (incomeOwnershipService), the landlord statement's "passed on when paid"
//                  additions, held funds, and the ledger owner key.
//   - statement  → never in the billed rent/utility columns (includeInLandlordStatement false); a
//                  landlord-owned charge is passed on when it is PAID, the same as every other charge
//                  that is not rent or utilities.
//   - penalties  → metadata.lateFeeApplies lets late penalty rules charge on it.
//   - tax        → the type's tax code, unless the request chose one.
//   - income     → the type's income account, unless the request chose one.
import CompanySettings from "../models/CompanySettings.js";

export const CHARGE_KEY_PREFIX = "charge:";
const CACHE_TTL_MS = 30 * 1000;
const cache = new Map(); // businessId -> { types, expiresAt }

export const clearChargeTypeCache = (businessId = null) => {
  if (businessId) cache.delete(String(businessId));
  else cache.clear();
};

export const slugifyChargeCode = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);

export const isChargeTypeKey = (billItemKey = "") =>
  String(billItemKey || "").trim().toLowerCase().startsWith(CHARGE_KEY_PREFIX);

export const chargeCodeFromKey = (billItemKey = "") =>
  isChargeTypeKey(billItemKey) ? String(billItemKey).trim().toLowerCase().slice(CHARGE_KEY_PREFIX.length) : "";

export const chargeKeyForCode = (code = "") => `${CHARGE_KEY_PREFIX}${slugifyChargeCode(code)}`;

/** All of a company's charge types (active and archived — archived ones still describe old invoices). */
export const getChargeTypes = async (businessId) => {
  const key = String(businessId || "");
  if (!key) return [];
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.types;
  const settings = await CompanySettings.findOne({ company: businessId }).select("chargeTypes").lean();
  const types = Array.isArray(settings?.chargeTypes) ? settings.chargeTypes : [];
  cache.set(key, { types, expiresAt: Date.now() + CACHE_TTL_MS });
  return types;
};

export const findChargeTypeByKey = (types = [], billItemKey = "") => {
  const code = chargeCodeFromKey(billItemKey);
  if (!code) return null;
  return types.find((t) => String(t?.code || "").toLowerCase() === code) || null;
};

/** The owner as metadata.chargeOwner spells it. */
export const chargeOwnerFor = (chargeType = {}) => (chargeType?.owner === "landlord" ? "landlord" : "manager");

/**
 * Metadata a charge-type invoice or note must carry. Settings-derived fields always win over the
 * request; everything else in `metadata` is kept.
 */
export const buildChargeTypeMetadata = (chargeType, metadata = {}) => ({
  ...(metadata && typeof metadata === "object" ? metadata : {}),
  billItemKey: chargeKeyForCode(chargeType.code),
  billItemLabel: chargeType.name,
  chargeTypeId: String(chargeType._id || ""),
  chargeOwner: chargeOwnerFor(chargeType),
  lateFeeApplies: chargeType.lateFeeApplies === true,
  includeInLandlordStatement: false,
  includeInCategoryTotals: false,
  invoicePriorityCategory: "other",
});

/** Tax fields to send to the invoice tax engine, or {} to leave the company default. */
export const chargeTypeTaxPayload = (chargeType = {}) => {
  const code = String(chargeType?.taxCodeKey || "").trim();
  if (!code) return {};
  if (code === "no_tax") return { isTaxable: false, taxCodeKey: "no_tax" };
  return { isTaxable: true, taxCodeKey: code };
};

/**
 * Resolve the charge type for an OTHER_CHARGE invoice/note request tagged "charge:<code>".
 * Returns null when the request is not a charge-type charge. Throws 400 when the tag names a
 * charge type the company does not have.
 */
export const resolveChargeTypeForRequest = async ({ businessId, category, metadata }) => {
  const billItemKey = String(metadata?.billItemKey || "");
  if (!isChargeTypeKey(billItemKey)) return null;
  if (String(category || "").toUpperCase() !== "OTHER_CHARGE") {
    const error = new Error("Charge types are billed as other charges.");
    error.statusCode = 400;
    throw error;
  }
  const chargeType = findChargeTypeByKey(await getChargeTypes(businessId), billItemKey);
  if (!chargeType) {
    const error = new Error("This charge type was not found. Set it up under Settings → Charge Types.");
    error.statusCode = 400;
    throw error;
  }
  return chargeType;
};

/** Clean a tenant's recurring charge rows (tenant.recurringCharges) against the company's charge types. */
export const sanitizeRecurringCharges = (rows = [], types = []) => {
  if (!Array.isArray(rows)) return [];
  const byCode = new Map(types.map((t) => [String(t?.code || "").toLowerCase(), t]));
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const code = slugifyChargeCode(row?.chargeType || row?.code || "");
    const type = byCode.get(code);
    const amount = Math.round(Number(row?.amount || 0) * 100) / 100;
    if (!type || !(amount > 0) || seen.has(code)) continue;
    seen.add(code);
    out.push({ chargeType: code, label: type.name, amount });
  }
  return out;
};
