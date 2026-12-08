// Milik Legal setup: defaults, validation and the matter-number formatter.
// The default practice areas, matter types and stages are a starting point for a typical firm and are
// fully editable; they are being checked against real firms in the advocate interviews.
import mongoose from "mongoose";
import LegalSettings, { ETIMS_TIMINGS, TIME_GROUPINGS } from "../models/LegalSettings.js";
import User from "../../../models/User.js";
import { createError } from "../../../utils/error.js";

export const DEFAULT_PRACTICE_AREAS = [
  { code: "LIT",  name: "Litigation" },
  { code: "CONV", name: "Conveyancing" },
  { code: "CORP", name: "Corporate & Commercial" },
  { code: "SUCC", name: "Succession & Probate" },
  { code: "FAM",  name: "Family" },
  { code: "EMP",  name: "Employment" },
  { code: "DEBT", name: "Debt Recovery" },
];

export const DEFAULT_MATTER_TYPES = [
  { key: "civil-suit",      name: "Civil suit",             practiceArea: "LIT",  stages: ["Instructions", "Pleadings", "Pre-trial", "Hearing", "Judgment", "Execution"] },
  { key: "appeal",          name: "Appeal",                 practiceArea: "LIT",  stages: ["Notice of appeal", "Record of appeal", "Hearing", "Judgment"] },
  { key: "sale-purchase",   name: "Sale / purchase",        practiceArea: "CONV", stages: ["Instructions", "Searches & due diligence", "Agreement", "Consents & clearances", "Completion", "Registration"] },
  { key: "charge",          name: "Charge (bank security)", practiceArea: "CONV", stages: ["Instructions", "Searches", "Documentation", "Registration"] },
  { key: "company-matter",  name: "Company matter",         practiceArea: "CORP", stages: ["Instructions", "Drafting", "Review", "Execution", "Filing"] },
  { key: "succession",      name: "Succession cause",       practiceArea: "SUCC", stages: ["Instructions", "Petition filed", "Gazettement", "Grant issued", "Confirmation", "Distribution"] },
  { key: "family-matter",   name: "Family matter",          practiceArea: "FAM",  stages: ["Instructions", "Filing", "Mediation", "Hearing", "Judgment"] },
  { key: "employment-claim",name: "Employment claim",       practiceArea: "EMP",  stages: ["Instructions", "Demand", "Filing", "Hearing", "Award"] },
  { key: "debt-recovery",   name: "Debt recovery",          practiceArea: "DEBT", stages: ["Instructions", "Demand letter", "Suit filed", "Judgment", "Execution", "Recovered"] },
];

const defaultSettings = (business) => ({
  business,
  practiceAreas: DEFAULT_PRACTICE_AREAS.map((area) => ({ ...area, active: true })),
  matterTypes: DEFAULT_MATTER_TYPES.map((type) => ({ ...type, stages: [...type.stages], active: true })),
});

// ─── Matter numbers ──────────────────────────────────────────────────────────

const NUMBER_TOKENS = ["PREFIX", "AREA", "YYYY", "YY", "SEQ"];
const TOKEN_PATTERN = /\{([A-Z]+)\}/g;

export const formatMatterNumber = ({ format, prefix = "", area = "", date = new Date(), seq = 1, seqDigits = 4 }) => {
  const year = String(new Date(date).getFullYear());
  const values = {
    PREFIX: prefix,
    AREA: area,
    YYYY: year,
    YY: year.slice(-2),
    SEQ: String(seq).padStart(seqDigits, "0"),
  };
  return String(format || "")
    .replace(TOKEN_PATTERN, (_, token) => values[token] ?? "")
    // a blank token (no prefix, say) must not leave "//" or a leading "/" behind
    .replace(/([/\-._])[/\-._]+/g, "$1")
    .replace(/^[/\-._]+|[/\-._]+$/g, "");
};

// ─── Validation ──────────────────────────────────────────────────────────────

const bad = (message) => createError(400, message);
const text = (value, max) => String(value ?? "").trim().slice(0, max);
const isPlainObject = (value) => value && typeof value === "object" && !Array.isArray(value);

const numberIn = (value, { min, max, label, integer = false }) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw bad(`${label} must be ${integer ? "a whole number " : ""}between ${min} and ${max}`);
  }
  return n;
};

const clockTime = (value, label) => {
  const v = String(value ?? "").trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad(`${label} must be a time like 06:00`);
  return v;
};

const sanitizeNumbering = (raw) => {
  const prefix = text(raw.prefix, 10).toUpperCase();
  if (prefix && !/^[A-Z0-9]+$/.test(prefix)) throw bad("Matter number prefix can only use letters and numbers");
  const format = text(raw.format, 60).toUpperCase();
  if (!format.includes("{SEQ}")) throw bad("Matter number format must include {SEQ}");
  const unknown = [...format.matchAll(TOKEN_PATTERN)].map((m) => m[1]).filter((t) => !NUMBER_TOKENS.includes(t));
  if (unknown.length) throw bad(`Unknown matter number token: {${unknown[0]}}`);
  if (!/^[A-Z0-9{}/\-._]+$/.test(format)) throw bad("Matter number format can only use letters, numbers, tokens and / - . _");
  if (format.includes("{PREFIX}") && !prefix) throw bad("Set a prefix, or remove {PREFIX} from the format");
  return {
    prefix,
    format,
    seqDigits: numberIn(raw.seqDigits ?? 4, { min: 1, max: 8, label: "Sequence digits", integer: true }),
    resetYearly: raw.resetYearly === undefined ? true : Boolean(raw.resetYearly),
  };
};

const sanitizePracticeAreas = (list) => {
  if (!Array.isArray(list)) throw bad("Practice areas must be a list");
  if (list.length > 30) throw bad("At most 30 practice areas");
  const seen = new Set();
  const areas = list.map((row) => {
    const code = text(row?.code, 8).toUpperCase();
    const name = text(row?.name, 60);
    if (!/^[A-Z0-9]{2,8}$/.test(code)) throw bad("Each practice area needs a 2 to 8 letter code");
    if (!name) throw bad(`Practice area ${code} needs a name`);
    if (seen.has(code)) throw bad(`Practice area code ${code} is used twice`);
    seen.add(code);
    return { code, name, active: row?.active === undefined ? true : Boolean(row.active) };
  });
  if (!areas.some((a) => a.active)) throw bad("Keep at least one practice area active");
  return areas;
};

const slug = (value) => String(value || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

const sanitizeMatterTypes = (list, areaCodes) => {
  if (!Array.isArray(list)) throw bad("Matter types must be a list");
  if (list.length > 60) throw bad("At most 60 matter types");
  const seen = new Set();
  return list.map((row) => {
    const name = text(row?.name, 60);
    if (!name) throw bad("Each matter type needs a name");
    const key = slug(row?.key || name);
    if (!key) throw bad(`Matter type "${name}" needs a key`);
    if (seen.has(key)) throw bad(`Matter type "${name}" is listed twice`);
    seen.add(key);
    const practiceArea = text(row?.practiceArea, 8).toUpperCase();
    if (!areaCodes.has(practiceArea)) throw bad(`Matter type "${name}" points at practice area "${practiceArea}", which does not exist`);
    const stages = [...new Set((Array.isArray(row?.stages) ? row.stages : []).map((s) => text(s, 60)).filter(Boolean))];
    if (stages.length > 20) throw bad(`Matter type "${name}" has more than 20 stages`);
    return { key, name, practiceArea, stages, active: row?.active === undefined ? true : Boolean(row.active) };
  });
};

const sanitizeUserRates = async (business, list) => {
  if (!Array.isArray(list)) throw bad("Advocate rates must be a list");
  const rates = new Map();
  for (const row of list) {
    const id = String(row?.user || "");
    if (!mongoose.Types.ObjectId.isValid(id)) throw bad("Advocate rate has an invalid user");
    rates.set(id, numberIn(row?.rate, { min: 0, max: 10_000_000, label: "Hourly rate" }));
  }
  if (!rates.size) return [];
  // Only people who work in this company can carry a rate here.
  const members = await User.find({
    _id: { $in: [...rates.keys()] },
    $or: [{ company: business }, { "companyAssignments.company": business }],
  }).select("_id").lean();
  if (members.length !== rates.size) throw bad("An advocate rate points at someone outside this company");
  return [...rates].map(([user, rate]) => ({ user, rate }));
};

// ─── Read / write ────────────────────────────────────────────────────────────

export const getLegalSettings = async (business) => {
  const existing = await LegalSettings.findOne({ business }).lean();
  if (existing) return existing;
  // Two first reads at once must not create two documents: the unique index plus an upsert settles it.
  return LegalSettings.findOneAndUpdate(
    { business },
    { $setOnInsert: defaultSettings(business) },
    { upsert: true, new: true, setDefaultsOnInsert: true, lean: true }
  );
};

// Only the sections present in the body change, so a page that edits one section can't wipe another.
export const updateLegalSettings = async (business, body = {}, userId = null) => {
  const current = await getLegalSettings(business);
  const set = {};

  if (isPlainObject(body.matterNumbering)) set.matterNumbering = sanitizeNumbering({ ...current.matterNumbering, ...body.matterNumbering });

  const areas = body.practiceAreas !== undefined ? sanitizePracticeAreas(body.practiceAreas) : current.practiceAreas;
  if (body.practiceAreas !== undefined) set.practiceAreas = areas;
  if (body.matterTypes !== undefined || body.practiceAreas !== undefined) {
    // Removing a practice area must not leave matter types pointing at it.
    set.matterTypes = sanitizeMatterTypes(body.matterTypes ?? current.matterTypes, new Set(areas.map((a) => a.code)));
  }

  if (isPlainObject(body.time)) {
    const t = body.time;
    set["time.billingUnitMinutes"] = numberIn(t.billingUnitMinutes ?? current.time.billingUnitMinutes, { min: 1, max: 60, label: "Billing unit", integer: true });
    set["time.defaultHourlyRate"] = numberIn(t.defaultHourlyRate ?? current.time.defaultHourlyRate, { min: 0, max: 10_000_000, label: "Default hourly rate" });
    if (t.userRates !== undefined) set["time.userRates"] = await sanitizeUserRates(business, t.userRates);
  }

  if (isPlainObject(body.feeNotes)) {
    const f = { ...current.feeNotes, ...body.feeNotes };
    if (!ETIMS_TIMINGS.includes(f.etimsTiming)) throw bad("eTIMS timing must be on_fee_note or on_payment");
    if (!TIME_GROUPINGS.includes(f.groupTimeBy)) throw bad("Group time by must be advocate or entry");
    set.feeNotes = {
      approvalRequired: Boolean(f.approvalRequired),
      etimsTiming: f.etimsTiming,
      interestRatePercent: numberIn(f.interestRatePercent, { min: 0, max: 100, label: "Interest rate" }),
      interestGraceDays: numberIn(f.interestGraceDays, { min: 0, max: 365, label: "Interest grace period", integer: true }),
      groupTimeBy: f.groupTimeBy,
    };
  }

  // Client-money accounts are chosen on the trust setup screen, which validates them against the chart.
  if (isPlainObject(body.trust) && body.trust.dualApprovalThreshold !== undefined) {
    set["trust.dualApprovalThreshold"] = numberIn(body.trust.dualApprovalThreshold, { min: 0, max: 1_000_000_000, label: "Second-approver threshold" });
  }

  if (isPlainObject(body.reminders)) {
    const r = { ...current.reminders, ...body.reminders };
    const days = [...new Set((Array.isArray(r.limitationWarningDays) ? r.limitationWarningDays : [])
      .map((d) => numberIn(d, { min: 1, max: 365, label: "Limitation warning day", integer: true })))].sort((a, b) => b - a);
    if (days.length > 5) throw bad("At most 5 limitation warnings");
    set.reminders = {
      dailyDigestTime: clockTime(r.dailyDigestTime, "Daily diary time"),
      dayBeforeReminder: Boolean(r.dayBeforeReminder),
      dayBeforeTime: clockTime(r.dayBeforeTime, "Day-before reminder time"),
      notifyClientByDefault: Boolean(r.notifyClientByDefault),
      limitationWarningDays: days,
    };
  }

  if (!Object.keys(set).length) return current;
  set.updatedBy = userId;
  return LegalSettings.findOneAndUpdate({ business }, { $set: set }, { new: true, runValidators: true, lean: true });
};

export const withNumberPreview = (settings) => {
  const n = settings?.matterNumbering || {};
  const area = settings?.practiceAreas?.find((a) => a.active)?.code || "LIT";
  return { ...settings, numberPreview: formatMatterNumber({ ...n, area, seq: 1 }) };
};
