// Website trial requests → leads in the licence provider's Sales CRM (MILIK SOFTWARE LIMITED runs
// its own sales pipeline on the Property Sales module, renamed through terminology).
//
// Idempotent: a request is linked to its lead (TrialRequest.saleLead), so running the sync again
// never duplicates. A request from someone who already has a lead (same email or phone) is folded
// into that lead as a note instead of creating a second one.
import TrialRequest from "../models/TrialRequest.js";
import SaleLead from "../modules/propertySale/models/SaleLead.js";
import SaleSettings from "../modules/propertySale/models/SaleSettings.js";
import { generateSequentialNumber } from "../modules/propertySale/services/businessScope.js";
import { normalizePhoneForStorage } from "../utils/phone.js";
import { getLicenceProvider } from "./licenceService.js";

export const WEBSITE_TRIAL_SOURCE = "website_trial";

const MODULE_LABELS = {
  property_management: "Property Management",
  property_sales: "Property Sales",
  car_wash: "Car Wash",
  human_resources: "HR & Payroll",
  inventory_pos: "Inventory & POS",
  accounting: "Accounting",
  client_billing: "Client Billing",
  legal: "Milik Legal",
  listings: "Listings",
};
const ROLE_LABELS = { property_manager: "Property manager", landlord: "Landlord" };

const valueOf = (name) => String(name || "").toLowerCase().replace(/\s+/g, "_");

// Where an imported request starts in the pipeline. Demo statuses come from the old demo flow.
// A stage the company hasn't configured falls back to the nearest built-in one.
const stageFor = (trialStatus, stageValues) => {
  const pick = (...candidates) => candidates.find((c) => !stageValues.size || stageValues.has(c)) || "new";
  switch (trialStatus) {
    case "contacted":
    case "demo_expired":
      return pick("contacted");
    case "demo_started":
      return pick("demo_done", "qualified", "contacted");
    default:
      return "new";
  }
};

const describeRequest = (t) => {
  const lines = [
    t.company && `Company: ${t.company}`,
    t.role && `Role: ${ROLE_LABELS[t.role] || t.role}`,
    t.portfolioSize && `Portfolio size: ${t.portfolioSize}`,
    [t.city, t.country].filter(Boolean).length && `Location: ${[t.city, t.country].filter(Boolean).join(", ")}`,
    t.notes && `Message: ${t.notes}`,
    t.rawPayload?.cameFrom && `Came from: ${t.rawPayload.cameFrom}`,
  ].filter(Boolean);
  return lines.join("\n");
};

const wantedModules = (t) => (t.selectedModules || []).map((m) => MODULE_LABELS[m] || m).join(", ");

const findExistingLead = async (business, trial) => {
  const phone = normalizePhoneForStorage(trial.phone || "");
  const or = [];
  if (trial.email) or.push({ email: String(trial.email).toLowerCase() });
  if (phone) or.push({ phone });
  if (!or.length) return null;
  return SaleLead.findOne({ business, $or: or }).sort({ createdAt: -1 });
};

const appendNote = (lead, note) =>
  SaleLead.updateOne(
    { _id: lead._id },
    { $set: { notes: [lead.notes, note].filter(Boolean).join("\n\n").slice(0, 5000), nextFollowUpDate: new Date() } }
  );

// One request → one lead. Returns "created", "merged" or null (nothing to do).
const syncOneTrial = async ({ trial, business, resubmitted, stageValues }) => {
  const when = new Date(trial.updatedAt || trial.createdAt || Date.now()).toLocaleDateString("en-GB");
  if (trial.saleLead) {
    // already a lead: only a fresh resubmission is worth a note
    if (!resubmitted) return null;
    const lead = await SaleLead.findOne({ _id: trial.saleLead, business });
    if (!lead) return null;
    await appendNote(lead, `Requested a trial again on ${when}.${wantedModules(trial) ? ` Interested in: ${wantedModules(trial)}.` : ""}`);
    return "merged";
  }

  const existing = await findExistingLead(business, trial);
  if (existing) {
    await appendNote(existing, `Website trial request on ${when}.\n${describeRequest(trial)}`);
    await TrialRequest.updateOne({ _id: trial._id, $or: [{ saleLead: null }, { saleLead: { $exists: false } }] }, { $set: { saleLead: existing._id } });
    return "merged";
  }

  const leadNumber = await generateSequentialNumber(SaleLead, business, "LDR");
  const stage = stageFor(trial.status, stageValues);
  const lead = await SaleLead.create({
    business,
    leadNumber,
    fullName: trial.name || trial.company || trial.email,
    phone: trial.phone || "",
    email: trial.email || "",
    source: WEBSITE_TRIAL_SOURCE,
    status: stage,
    customerType: ROLE_LABELS[trial.role] || "",
    purchaseRequirements: wantedModules(trial),
    notes: describeRequest(trial),
    // a new request gets a same-day follow-up; an old expired demo needs one too
    nextFollowUpDate: stage === "new" || trial.status === "demo_expired" ? new Date() : null,
  });
  // claim the request; if another sync got there first, drop this copy
  const claim = await TrialRequest.updateOne(
    { _id: trial._id, $or: [{ saleLead: null }, { saleLead: { $exists: false } }] },
    { $set: { saleLead: lead._id } }
  );
  if (!claim.modifiedCount) {
    await SaleLead.deleteOne({ _id: lead._id });
    return null;
  }
  return "created";
};

/**
 * Links website requests to Sales CRM leads in the licence provider company.
 * trialIds: limit to these requests (a fresh submission); omitted = every request not yet linked.
 * resubmitted: the same person sent the form again (their request was updated in place).
 */
export const syncTrialRequestsToLeads = async ({ trialIds = null, resubmitted = false } = {}) => {
  const provider = await getLicenceProvider();
  if (!provider) return { created: 0, merged: 0, skipped: "no licence provider" };
  const business = provider._id;

  const filter = trialIds ? { _id: { $in: trialIds } } : { $or: [{ saleLead: null }, { saleLead: { $exists: false } }] };
  const trials = await TrialRequest.find(filter).sort({ createdAt: 1 }).lean();
  if (!trials.length) return { created: 0, merged: 0 };

  const settings = await SaleSettings.findOne({ business }).select("pipelineStages").lean();
  const stageValues = new Set((settings?.pipelineStages || []).filter((s) => s.isActive !== false).map((s) => valueOf(s.name)));

  let created = 0;
  let merged = 0;
  let failed = 0;
  // one bad request is logged and skipped, it doesn't stop the rest of the batch
  for (const trial of trials) {
    try {
      const result = await syncOneTrial({ trial, business, resubmitted, stageValues });
      if (result === "created") created += 1;
      else if (result === "merged") merged += 1;
    } catch (err) {
      failed += 1;
      console.error(`[trial-leads] sync failed for trial request ${trial._id}:`, err?.message || err);
    }
  }
  return failed ? { created, merged, failed } : { created, merged };
};
