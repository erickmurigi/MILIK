import { createError } from "../../../utils/error.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleSettings from "../models/SaleSettings.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleProject from "../models/SaleProject.js";
import SaleLead, { LEAD_STATUSES } from "../models/SaleLead.js";
import { cleanAttributes } from "../services/listingAttributes.js";
import { resolveActiveBusinessId, currentUserId, reserveSequentialNumberBlock } from "../services/businessScope.js";
import { resolvePhone } from "../../../utils/phone.js";

// Phone cells: Excel drops the leading 0 (712345678), people type 254… / +254… — all become 0712345678
// before validation and duplicate matching. Buyers and leads may be abroad, so a +country number is
// accepted for them; owners and agents follow the Kenyan rule used for tenants and landlords.
const takePhone = (row, field, label, options) => {
  const { value, error } = resolvePhone(row[field], options);
  if (error) throw new Error(`${label}: ${error}`);
  row[field] = value;
};

const LISTING_PROPERTY_TYPES = ["plot", "house", "apartment", "commercial", "land", "other"];
const LISTING_SIZE_UNITS     = ["sqm", "sqft", "acres", "hectares"];
// under_contract / sold / reserved are driven by the offers + deals workflow and must never be
// imported directly (they would bypass every deal/offer guard).
const LISTING_IMPORT_STATUSES = ["available", "withdrawn"];
const BUYER_SOURCES          = ["walk_in", "referral", "online", "social_media", "agent", "cold_call", "other"];
const BUYER_KYC_STATUSES     = ["pending", "verified", "rejected"];

// Property types and sources are free-form: the built-ins plus whatever the business added in Sale Settings.
// Incoming values are matched case-insensitively and stored in the same form the forms use
// (types: lowercase name; sources: lowercase name with underscores).
const typeValue   = (v) => String(v ?? "").trim().toLowerCase();
const sourceValue = (v) => typeValue(v).replace(/\s+/g, "_");
const allowedFrom = async (business, builtIn, key, toValue) => {
  const settings = await SaleSettings.findOne({ business }).select(key).lean();
  const custom = (settings?.[key] ?? []).filter((i) => i.isActive !== false).map((i) => toValue(i.name));
  return new Set([...builtIn, ...custom]);
};

// Case-insensitive matching for the duplicate look-ups
const CI_COLLATION = { locale: "en", strength: 2 };
export const norm    = (v) => String(v ?? "").trim().toLowerCase();
export const clean   = (v) => String(v ?? "").trim();
export const isBlank = (v) => v == null || String(v).trim() === "";
const MAX_ROWS = 1000;

// ── Linked records by name or number ──────────────────────────────────────────
// Import files refer to agents / owners / projects the way people know them: by name ("Jane Wanjiru")
// or by number ("AGT003"). Every candidate is loaded once per import (one query), then each row is
// matched in memory. A name shared by two records is rejected rather than guessed.
export const loadRefs = async (Model, business, numberField, nameField, extraFilter = {}) => {
  const docs = await Model.find({ business, ...extraFilter })
    .select(`_id ${numberField} ${nameField} status location town county country currency`)
    .lean();
  const byNumber = new Map();
  const byName = new Map();
  for (const d of docs) {
    if (d[numberField]) byNumber.set(norm(d[numberField]), d);
    const n = norm(d[nameField]);
    if (n) byName.set(n, [...(byName.get(n) || []), d]);
  }
  return { byNumber, byName };
};

// → { doc } | { error } | {} (blank cell)
export const resolveRef = (refs, raw, label, numberHint) => {
  if (isBlank(raw)) return {};
  const key = norm(raw);
  const byNo = refs.byNumber.get(key);
  if (byNo) return { doc: byNo };
  const matches = refs.byName.get(key) || [];
  if (matches.length === 1) return { doc: matches[0] };
  if (matches.length > 1) return { error: `${label} "${clean(raw)}" matches ${matches.length} records - use the ${numberHint} instead` };
  return { error: `${label} "${clean(raw)}" not found` };
};

export const parseDateCell = (v, label) => {
  if (isBlank(v)) return null;
  const s = clean(v);
  // dd/mm/yyyy (how dates are usually typed here) or yyyy-mm-dd (the template's format)
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  const d = dmy ? new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))) : new Date(s);
  if (Number.isNaN(d.getTime())) throw new Error(`${label} must be a date (e.g. 2026-12-31)`);
  return d;
};

export const optionalNonNegative = (v, label) => {
  if (isBlank(v)) return null;
  const n = Number(String(v).replace(/,/g, ""));
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} must be a number of 0 or more`);
  return n;
};

const checkRowCount = (rows, noun) => {
  if (!Array.isArray(rows) || rows.length === 0) return "No records provided";
  if (rows.length > MAX_ROWS) return `Maximum ${MAX_ROWS} ${noun} per import`;
  return null;
};

// Contact-style records (owners, agents, leads): natural key = ID number, else phone, else email.
const contactKey = (row) => {
  const id = norm(row.idNumber), phone = norm(row.phone), email = norm(row.email);
  return id ? `id:${id}` : phone ? `ph:${phone}` : email ? `em:${email}` : null;
};

const contactLookupOr = (validRows) => {
  const pick = (prefix, field) => [...new Set(validRows.filter((v) => v.key?.startsWith(prefix)).map((v) => clean(v.row[field])))];
  const or = [];
  const ids = pick("id:", "idNumber"), phones = pick("ph:", "phone"), emails = pick("em:", "email");
  if (ids.length)    or.push({ idNumber: { $in: ids } });
  if (phones.length) or.push({ phone: { $in: phones } });
  if (emails.length) or.push({ email: { $in: emails } });
  return or;
};

// Rows already in the business (by contact key) or repeated in the file are reported, not inserted.
const splitContactDuplicates = async ({ Model, business, numberField, labelField, validRows, failed }) => {
  const or = contactLookupOr(validRows);
  const existing = or.length
    ? await Model.find({ business, $or: or }).collation(CI_COLLATION).select(`${numberField} idNumber phone email`).lean()
    : [];
  const existingByKey = new Map();
  for (const e of existing) {
    if (e.idNumber) existingByKey.set(`id:${norm(e.idNumber)}`, e[numberField]);
    if (e.phone)    existingByKey.set(`ph:${norm(e.phone)}`, e[numberField]);
    if (e.email)    existingByKey.set(`em:${norm(e.email)}`, e[numberField]);
  }
  let skippedDuplicates = 0;
  const candidates = [];
  const seenInFile = new Map();
  for (const v of validRows) {
    const existingNo = v.key && existingByKey.get(v.key);
    if (existingNo) {
      failed.push({ row: v.rowNo, [labelField]: v.label, duplicate: true, error: `Duplicate - already exists as ${existingNo}` });
      skippedDuplicates++;
    } else if (v.key && seenInFile.has(v.key)) {
      failed.push({ row: v.rowNo, [labelField]: v.label, duplicate: true, error: `Duplicate of row ${seenInFile.get(v.key)} in this file` });
      skippedDuplicates++;
    } else {
      if (v.key) seenInFile.set(v.key, v.rowNo);
      candidates.push(v);
    }
  }
  return { candidates, skippedDuplicates };
};

// Reserve the numbering block in one round trip, insert in one batch, split into successful / failed rows.
const insertCandidates = async ({ Model, business, prefix, numberField, labelField, candidates, buildDoc, failed }) => {
  const successful = [];
  if (!candidates.length) return successful;
  const numbers = await reserveSequentialNumberBlock(business, prefix, candidates.length);
  const docs = candidates.map((v, idx) => ({ ...buildDoc(v), business, [numberField]: numbers[idx] }));
  const { inserted, errors } = await insertBatch(Model, docs, numberField);
  candidates.forEach((v, idx) => {
    if (inserted.has(idx)) successful.push({ [numberField]: docs[idx][numberField], [labelField]: v.label });
    else failed.push({ row: v.rowNo, [labelField]: v.label, error: errors.get(idx) || "Record was not saved" });
  });
  return successful;
};

/**
 * Validates every doc against the Mongoose schema first (so one bad row never aborts the batch), then
 * inserts the rest with { ordered: false } and harvests per-row write errors.
 * Returns { inserted: Set<idx>, errors: Map<idx, message> } — never throws for row-level problems.
 * `numberField` is the unique sequence field used to match insertMany's returned docs back to input rows.
 */
const insertBatch = async (Model, docs, numberField) => {
  const errors = new Map();
  const inserted = new Set();
  const toInsert = [];
  const idxMap = [];

  docs.forEach((d, idx) => {
    const vErr = new Model(d).validateSync();
    if (vErr) {
      const first = Object.values(vErr.errors || {})[0];
      errors.set(idx, first?.message || vErr.message);
    } else {
      toInsert.push(d);
      idxMap.push(idx);
    }
  });

  if (!toInsert.length) return { inserted, errors };

  try {
    const result = await Model.insertMany(toInsert, { ordered: false });
    const savedNumbers = new Set(result.map((doc) => doc[numberField]));
    toInsert.forEach((d, k) => {
      if (savedNumbers.has(d[numberField])) inserted.add(idxMap[k]);
      else errors.set(idxMap[k], "Record was not saved");
    });
  } catch (err) {
    const writeErrors = [].concat(err?.writeErrors || []);
    if (writeErrors.length) {
      const failedAt = new Map(
        writeErrors.map((we) => [we.index ?? we.err?.index, we.errmsg || we.err?.errmsg || we.message || "Write failed"])
      );
      toInsert.forEach((_, k) => {
        if (failedAt.has(k)) errors.set(idxMap[k], failedAt.get(k));
        else inserted.add(idxMap[k]);
      });
    } else {
      // Non-bulk failure (e.g. connection) — nothing is known to be saved; report every remaining row.
      idxMap.forEach((idx) => errors.set(idx, err?.message || "Insert failed"));
    }
  }
  return { inserted, errors };
};

// ── Listings bulk import ──────────────────────────────────────────────────────

const bulkImportListingsHandler = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const rows     = req.body;

    if (!Array.isArray(rows) || rows.length === 0)
      return next(createError(400, "No records provided"));
    if (rows.length > 1000)
      return next(createError(400, "Maximum 1000 listings per import"));

    // Property types (the built-ins plus the company's own; a type's extra fields come with it), and the
    // projects / agents the rows name — all loaded together, once.
    const needsProjects = rows.some((r) => !isBlank(r?.project));
    const needsAgents = rows.some((r) => !isBlank(r?.agent));
    const [typeSettings, projectRefs, agentRefs] = await Promise.all([
      SaleSettings.findOne({ business }).select("propertyTypes").lean(),
      needsProjects ? loadRefs(SaleProject, business, "projectNumber", "name") : null,
      needsAgents ? loadRefs(SaleAgent, business, "agentNumber", "fullName", { status: "active" }) : null,
    ]);
    const projectById = new Map();
    const allowedTypes = new Set([
      ...LISTING_PROPERTY_TYPES,
      ...(typeSettings?.propertyTypes ?? []).filter((t) => t.isActive !== false).map((t) => typeValue(t.name)),
    ]);
    const fieldsByType = new Map((typeSettings?.propertyTypes ?? []).map((t) => [typeValue(t.name), t.fields ?? []]));
    const failed = [];
    const validRows = []; // { row, rowNo, key, deed }

    rows.forEach((raw, i) => {
      const row = raw && typeof raw === "object" ? raw : {};
      try {
        // A unit of a project: the project (by name or number) plus a unit number unique inside it. The
        // title defaults to "<Project> – <Unit>" and blank location fields come from the project, the same
        // as units generated on the project page.
        if (!isBlank(row.project)) {
          const { doc: project, error } = resolveRef(projectRefs, row.project, "Project", "project number (e.g. PRJ001)");
          if (error) throw new Error(error);
          if (project.status === "archived") throw new Error(`Project "${clean(row.project)}" is archived - restore it before adding units`);
          if (isBlank(row.unitNumber)) throw new Error("Unit Number is required for a unit inside a project");
          row.projectId = project._id;
          row.unitNumber = clean(row.unitNumber);
          row.block = clean(row.block);
          row.floor = clean(row.floor);
          projectById.set(String(project._id), project);
          if (isBlank(row.title)) row.title = `${project.name} – ${row.unitNumber}`;
        } else if (!isBlank(row.unitNumber) || !isBlank(row.block) || !isBlank(row.floor)) {
          throw new Error("Unit Number / Block / Floor need a Project - leave them blank for a standalone listing");
        }
        if (!isBlank(row.agent)) {
          const { doc: agent, error } = resolveRef(agentRefs, row.agent, "Agent", "agent number (e.g. AGT001)");
          if (error) throw new Error(`${error} or inactive`);
          row.agentId = agent._id;
        }
        if (isBlank(row.title))
          throw new Error("Title is required");
        if (isBlank(row.askingPrice) || !Number.isFinite(Number(row.askingPrice)) || Number(row.askingPrice) < 0)
          throw new Error("Asking Price must be a valid non-negative number");
        if (!isBlank(row.size) && (!Number.isFinite(Number(row.size)) || Number(row.size) < 0))
          throw new Error("Size must be a valid non-negative number");
        if (!isBlank(row.netArea) && (!Number.isFinite(Number(row.netArea)) || Number(row.netArea) < 0))
          throw new Error("Net Area must be a valid non-negative number");
        if (!isBlank(row.balconyArea) && (!Number.isFinite(Number(row.balconyArea)) || Number(row.balconyArea) < 0))
          throw new Error("Balcony Area must be a valid non-negative number");
        if (!isBlank(row.propertyType)) {
          const pt = typeValue(row.propertyType);
          if (!allowedTypes.has(pt)) throw new Error(`Invalid Property Type: ${row.propertyType} (add it in Sale Settings first)`);
          row.propertyType = pt;
        }
        // Extra columns the file added (row.extra: { header: value }) are matched to the type's custom fields by name
        // or key, then validated exactly like the form does. Columns that belong to other types are ignored.
        const typeFields = fieldsByType.get(typeValue(row.propertyType) || "plot") ?? [];
        if (typeFields.length) {
          const extra = row.extra && typeof row.extra === "object" && !Array.isArray(row.extra) ? row.extra : {};
          const byHeader = new Map(Object.entries(extra).map(([h, v]) => [typeValue(String(h).replace(/\*/g, "")), v]));
          const input = {};
          for (const f of typeFields) input[f.key] = byHeader.get(typeValue(f.label)) ?? byHeader.get(f.key);
          const cleaned = cleanAttributes(typeFields, input);
          if (cleaned.error) throw new Error(cleaned.error);
          row.attributes = cleaned.attributes;
        }
        if (row.sizeUnit && !LISTING_SIZE_UNITS.includes(row.sizeUnit))
          throw new Error(`Invalid Size Unit: ${row.sizeUnit}`);
        if (row.status && !LISTING_IMPORT_STATUSES.includes(row.status))
          throw new Error(`Invalid Status: ${row.status} (only ${LISTING_IMPORT_STATUSES.join(" / ")} can be imported; sales statuses are set through offers and deals)`);
        // Natural key: a project unit is its project + unit number; otherwise the title deed number when
        // present, else title + location
        const deed = norm(row.titleDeedNumber);
        const key = row.projectId
          ? `u:${row.projectId}|${norm(row.unitNumber)}`
          : deed ? `d:${deed}` : `t:${norm(row.title)}|${norm(row.location)}`;
        validRows.push({ row, rowNo: i + 1, key, deed });
      } catch (err) {
        failed.push({ row: i + 1, title: row.title || "", error: err.message });
      }
    });

    // Idempotency: skip rows that already exist in this business, and repeats inside the file itself.
    let skippedDuplicates = 0;
    let candidates = validRows;
    if (validRows.length) {
      const standalone = validRows.filter((v) => !v.row.projectId);
      const deeds  = [...new Set(standalone.filter((v) => v.deed).map((v) => clean(v.row.titleDeedNumber)))];
      const titles = [...new Set(standalone.filter((v) => !v.deed).map((v) => clean(v.row.title)))];
      const unitProjects = [...new Set(validRows.filter((v) => v.row.projectId).map((v) => String(v.row.projectId)))];
      const or = [];
      if (deeds.length)  or.push({ titleDeedNumber: { $in: deeds } });
      if (titles.length) or.push({ title: { $in: titles } });
      if (unitProjects.length) or.push({ project: { $in: unitProjects }, unitNumber: { $ne: "" } });

      const existingByKey = new Map();
      if (or.length) {
        const existing = await SaleListing.find({ business, $or: or })
          .collation(CI_COLLATION)
          .select("listingNumber title location titleDeedNumber project unitNumber")
          .lean();
        for (const e of existing) {
          if (e.project && e.unitNumber) existingByKey.set(`u:${e.project}|${norm(e.unitNumber)}`, e.listingNumber);
          if (e.titleDeedNumber) existingByKey.set(`d:${norm(e.titleDeedNumber)}`, e.listingNumber);
          existingByKey.set(`t:${norm(e.title)}|${norm(e.location)}`, e.listingNumber);
        }
      }

      const seenInFile = new Map();
      candidates = [];
      for (const v of validRows) {
        const existingNo = existingByKey.get(v.key);
        if (existingNo) {
          failed.push({ row: v.rowNo, title: v.row.title || "", duplicate: true, error: `Duplicate — already exists as ${existingNo}` });
          skippedDuplicates++;
        } else if (seenInFile.has(v.key)) {
          failed.push({ row: v.rowNo, title: v.row.title || "", duplicate: true, error: `Duplicate of row ${seenInFile.get(v.key)} in this file` });
          skippedDuplicates++;
        } else {
          seenInFile.set(v.key, v.rowNo);
          candidates.push(v);
        }
      }
    }

    // Reserve the whole numbering block in one round trip, then insert in one batch
    // instead of one findOneAndUpdate + one create() per row. Numbers reserved for rows that
    // later fail simply leave a gap in the sequence.
    const successful = [];
    if (candidates.length) {
      const listingNumbers = await reserveSequentialNumberBlock(business, "LST", candidates.length);
      const docs = candidates.map(({ row }, idx) => {
        const project = row.projectId ? projectById.get(String(row.projectId)) : null;
        return {
        business,
        listingNumber: listingNumbers[idx],
        project:            row.projectId          || null,
        unitNumber:         row.projectId ? row.unitNumber : "",
        block:              row.projectId ? row.block : "",
        floor:              row.projectId ? row.floor : "",
        assignedAgent:      row.agentId            || null,
        title:              String(row.title).trim(),
        propertyType:       row.propertyType      || "plot",
        attributes:         row.attributes         || {},
        size:               !isBlank(row.size) ? Number(row.size) : null,
        sizeUnit:           row.sizeUnit           || "sqm",
        netArea:            !isBlank(row.netArea) ? Number(row.netArea) : null,
        balconyArea:        !isBlank(row.balconyArea) ? Number(row.balconyArea) : 0,
        location:           row.location           || project?.location || "",
        town:               row.town               || project?.town     || "",
        county:             row.county             || project?.county   || "",
        country:            row.country            || project?.country  || "Kenya",
        askingPrice:        Number(row.askingPrice),
        negotiable:         row.negotiable !== false && row.negotiable !== "No",
        currency:           row.currency           || project?.currency || "KES",
        status:             row.status             || "available",
        titleDeedAvailable: row.titleDeedAvailable === true || row.titleDeedAvailable === "Yes",
        titleDeedNumber:    row.titleDeedNumber    || "",
        amenities:          Array.isArray(row.amenities) ? row.amenities : [],
        notes:              row.notes              || "",
        createdBy:          userId,
        updatedBy:          userId,
        };
      });

      const { inserted, errors } = await insertBatch(SaleListing, docs, "listingNumber");
      candidates.forEach((v, idx) => {
        if (inserted.has(idx)) successful.push({ listingNumber: docs[idx].listingNumber, title: docs[idx].title });
        else failed.push({ row: v.rowNo, title: v.row.title || "", error: errors.get(idx) || "Record was not saved" });
      });
    }

    failed.sort((a, b) => a.row - b.row);
    res.status(200).json({ successful, failed, total: rows.length, skippedDuplicates });
  } catch (err) {
    next(err);
  }
};

// ── Buyers bulk import ────────────────────────────────────────────────────────

const bulkImportBuyersHandler = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const rows     = req.body;

    if (!Array.isArray(rows) || rows.length === 0)
      return next(createError(400, "No records provided"));
    if (rows.length > 1000)
      return next(createError(400, "Maximum 1000 buyers per import"));

    const allowedSources = await allowedFrom(business, BUYER_SOURCES, "leadSources", sourceValue);
    const failed = [];
    const validRows = []; // { row, rowNo, key }

    rows.forEach((raw, i) => {
      const row = raw && typeof raw === "object" ? raw : {};
      try {
        if (isBlank(row.fullName))
          throw new Error("Full Name is required");
        takePhone(row, "phone", "Phone", { allowInternational: true });
        if (!isBlank(row.source)) {
          const src = sourceValue(row.source);
          if (!allowedSources.has(src)) throw new Error(`Invalid Source: ${row.source} (add it in Sale Settings first)`);
          row.source = src;
        }
        if (row.kycStatus && !BUYER_KYC_STATUSES.includes(row.kycStatus))
          throw new Error(`Invalid KYC Status: ${row.kycStatus}`);
        // Natural key: ID number when present, else phone, else email
        const id = norm(row.idNumber), phone = norm(row.phone), email = norm(row.email);
        const key = id ? `id:${id}` : phone ? `ph:${phone}` : email ? `em:${email}` : null;
        validRows.push({ row, rowNo: i + 1, key });
      } catch (err) {
        failed.push({ row: i + 1, fullName: row.fullName || "", error: err.message });
      }
    });

    // Idempotency: skip rows that already exist in this business, and repeats inside the file itself.
    let skippedDuplicates = 0;
    let candidates = validRows;
    if (validRows.length) {
      const collect = (prefix, field) => [...new Set(
        validRows.filter((v) => v.key?.startsWith(prefix)).map((v) => clean(v.row[field]))
      )];
      const ids = collect("id:", "idNumber");
      const phones = collect("ph:", "phone");
      const emails = collect("em:", "email");
      const or = [];
      if (ids.length)    or.push({ idNumber: { $in: ids } });
      if (phones.length) or.push({ phone: { $in: phones } });
      if (emails.length) or.push({ email: { $in: emails } });

      const existingByKey = new Map();
      if (or.length) {
        const existing = await SaleBuyer.find({ business, $or: or })
          .collation(CI_COLLATION)
          .select("buyerNumber idNumber phone email")
          .lean();
        for (const e of existing) {
          if (e.idNumber) existingByKey.set(`id:${norm(e.idNumber)}`, e.buyerNumber);
          if (e.phone)    existingByKey.set(`ph:${norm(e.phone)}`, e.buyerNumber);
          if (e.email)    existingByKey.set(`em:${norm(e.email)}`, e.buyerNumber);
        }
      }

      const seenInFile = new Map();
      candidates = [];
      for (const v of validRows) {
        const existingNo = v.key && existingByKey.get(v.key);
        if (existingNo) {
          failed.push({ row: v.rowNo, fullName: v.row.fullName || "", duplicate: true, error: `Duplicate — already exists as ${existingNo}` });
          skippedDuplicates++;
        } else if (v.key && seenInFile.has(v.key)) {
          failed.push({ row: v.rowNo, fullName: v.row.fullName || "", duplicate: true, error: `Duplicate of row ${seenInFile.get(v.key)} in this file` });
          skippedDuplicates++;
        } else {
          if (v.key) seenInFile.set(v.key, v.rowNo);
          candidates.push(v);
        }
      }
    }

    // Reserve the whole numbering block in one round trip, then insert in one batch
    // instead of one findOneAndUpdate + one create() per row. Numbers reserved for rows that
    // later fail simply leave a gap in the sequence.
    const successful = [];
    if (candidates.length) {
      const buyerNumbers = await reserveSequentialNumberBlock(business, "BYR", candidates.length);
      const docs = candidates.map(({ row }, idx) => ({
        business,
        buyerNumber: buyerNumbers[idx],
        fullName:    String(row.fullName).trim(),
        idNumber:    row.idNumber    || "",
        phone:       row.phone       || "",
        email:       row.email       ? String(row.email).toLowerCase().trim() : "",
        address:     row.address     || "",
        nationality: row.nationality || "Kenyan",
        source:      row.source      || "walk_in",
        kycStatus:   row.kycStatus   || "pending",
        notes:       row.notes       || "",
        // A sales agent's imported buyers are their own (agentScope) — otherwise they'd vanish from their list.
        assignedAgent: req.saleAgentId || null,
        createdBy:   userId,
        updatedBy:   userId,
      }));

      const { inserted, errors } = await insertBatch(SaleBuyer, docs, "buyerNumber");
      candidates.forEach((v, idx) => {
        if (inserted.has(idx)) successful.push({ buyerNumber: docs[idx].buyerNumber, fullName: docs[idx].fullName });
        else failed.push({ row: v.rowNo, fullName: v.row.fullName || "", error: errors.get(idx) || "Record was not saved" });
      });
    }

    failed.sort((a, b) => a.row - b.row);
    res.status(200).json({ successful, failed, total: rows.length, skippedDuplicates });
  } catch (err) {
    next(err);
  }
};

// ── Owners bulk import ────────────────────────────────────────────────────────

const OWNER_STATUSES = ["active", "inactive"];

const bulkImportOwnersHandler = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const rows     = req.body;
    const countError = checkRowCount(rows, "owners");
    if (countError) return next(createError(400, countError));

    const failed = [];
    const validRows = [];
    rows.forEach((raw, i) => {
      const row = raw && typeof raw === "object" ? raw : {};
      try {
        if (isBlank(row.fullName)) throw new Error("Full Name is required");
        takePhone(row, "phone", "Phone");
        takePhone(row, "mobileNumber", "M-Pesa Number");
        const status = norm(row.status) || "active";
        if (!OWNER_STATUSES.includes(status)) throw new Error(`Invalid Status: ${row.status} (active or inactive)`);
        row.status = status;
        validRows.push({ row, rowNo: i + 1, key: contactKey(row), label: clean(row.fullName) });
      } catch (err) {
        failed.push({ row: i + 1, fullName: row.fullName || "", error: err.message });
      }
    });

    const { candidates, skippedDuplicates } = await splitContactDuplicates({
      Model: SaleOwner, business, numberField: "ownerNumber", labelField: "fullName", validRows, failed,
    });
    const successful = await insertCandidates({
      Model: SaleOwner, business, prefix: "OWN", numberField: "ownerNumber", labelField: "fullName", candidates, failed,
      buildDoc: ({ row }) => ({
        fullName: clean(row.fullName),
        phone:    clean(row.phone),
        email:    clean(row.email).toLowerCase(),
        idNumber: clean(row.idNumber),
        payeeBank: {
          bankName:      clean(row.bankName),
          branchName:    clean(row.branchName),
          accountName:   clean(row.accountName),
          accountNumber: clean(row.accountNumber),
          mobileNumber:  clean(row.mobileNumber),
        },
        status:    row.status,
        notes:     clean(row.notes),
        createdBy: userId,
        updatedBy: userId,
      }),
    });

    failed.sort((a, b) => a.row - b.row);
    res.status(200).json({ successful, failed, total: rows.length, skippedDuplicates });
  } catch (err) {
    next(err);
  }
};

// ── Agents bulk import ────────────────────────────────────────────────────────

const AGENT_STATUSES = ["active", "inactive"];
const AGENT_COMMISSION_TYPES = ["percentage", "flat"];

const bulkImportAgentsHandler = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const rows     = req.body;
    const countError = checkRowCount(rows, "agents");
    if (countError) return next(createError(400, countError));

    const failed = [];
    const validRows = [];
    rows.forEach((raw, i) => {
      const row = raw && typeof raw === "object" ? raw : {};
      try {
        if (isBlank(row.fullName)) throw new Error("Full Name is required");
        takePhone(row, "phone", "Phone");
        const commissionType = norm(row.commissionType) || "percentage";
        if (!AGENT_COMMISSION_TYPES.includes(commissionType)) throw new Error(`Invalid Commission Type: ${row.commissionType} (percentage or flat)`);
        const commissionRate = optionalNonNegative(row.commissionRate, "Commission Rate");
        if (commissionType === "percentage" && commissionRate != null && commissionRate > 100)
          throw new Error("Commission Rate cannot be more than 100%");
        const status = norm(row.status) || "active";
        if (!AGENT_STATUSES.includes(status)) throw new Error(`Invalid Status: ${row.status} (active or inactive)`);
        const agentType = norm(row.agentType) || "broker";
        if (!["broker", "employee"].includes(agentType)) throw new Error(`Invalid Agent Type: ${row.agentType} (broker or employee)`);
        Object.assign(row, { commissionType, commissionRate, status, agentType });
        validRows.push({ row, rowNo: i + 1, key: contactKey(row), label: clean(row.fullName) });
      } catch (err) {
        failed.push({ row: i + 1, fullName: row.fullName || "", error: err.message });
      }
    });

    const { candidates, skippedDuplicates } = await splitContactDuplicates({
      Model: SaleAgent, business, numberField: "agentNumber", labelField: "fullName", validRows, failed,
    });
    const successful = await insertCandidates({
      Model: SaleAgent, business, prefix: "AGT", numberField: "agentNumber", labelField: "fullName", candidates, failed,
      buildDoc: ({ row }) => ({
        fullName:       clean(row.fullName),
        phone:          clean(row.phone),
        email:          clean(row.email).toLowerCase(),
        idNumber:       clean(row.idNumber),
        commissionType: row.commissionType,
        ...(row.commissionRate != null && { commissionRate: row.commissionRate }), // else the model default
        agentType:      row.agentType,
        status:         row.status,
        notes:          clean(row.notes),
        createdBy:      userId,
        updatedBy:      userId,
      }),
    });

    failed.sort((a, b) => a.row - b.row);
    res.status(200).json({ successful, failed, total: rows.length, skippedDuplicates });
  } catch (err) {
    next(err);
  }
};

// ── Projects bulk import ──────────────────────────────────────────────────────

const bulkImportProjectsHandler = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const rows     = req.body;
    const countError = checkRowCount(rows, "projects");
    if (countError) return next(createError(400, countError));

    // Existing project names (names are unique per company, case-insensitive), and the agents / owners
    // the rows name — one query each, together.
    const [existingProjects, agentRefs, ownerRefs] = await Promise.all([
      SaleProject.find({ business }).select("projectNumber name").lean(),
      rows.some((r) => !isBlank(r?.agent)) ? loadRefs(SaleAgent, business, "agentNumber", "fullName", { status: "active" }) : null,
      rows.some((r) => !isBlank(r?.owner)) ? loadRefs(SaleOwner, business, "ownerNumber", "fullName", { status: "active" }) : null,
    ]);
    const existingByName = new Map(existingProjects.map((p) => [norm(p.name), p.projectNumber]));

    const failed = [];
    const candidates = [];
    const seenInFile = new Map();
    let skippedDuplicates = 0;
    rows.forEach((raw, i) => {
      const row = raw && typeof raw === "object" ? raw : {};
      const rowNo = i + 1;
      try {
        if (isBlank(row.name)) throw new Error("Project Name is required");
        const nameKey = norm(row.name);
        if (existingByName.has(nameKey)) {
          failed.push({ row: rowNo, name: clean(row.name), duplicate: true, error: `Duplicate - already exists as ${existingByName.get(nameKey)}` });
          skippedDuplicates++;
          return;
        }
        if (seenInFile.has(nameKey)) {
          failed.push({ row: rowNo, name: clean(row.name), duplicate: true, error: `Duplicate of row ${seenInFile.get(nameKey)} in this file` });
          skippedDuplicates++;
          return;
        }
        const agent = resolveRef(agentRefs, row.agent, "Agent", "agent number (e.g. AGT001)");
        if (agent.error) throw new Error(`${agent.error} or inactive`);
        const owner = resolveRef(ownerRefs, row.owner, "Owner", "owner number (e.g. OWN001)");
        if (owner.error) throw new Error(`${owner.error} or inactive`);
        const status = norm(row.status) || "active";
        if (!["active", "archived"].includes(status)) throw new Error(`Invalid Status: ${row.status} (active or archived)`);
        seenInFile.set(nameKey, rowNo);
        candidates.push({
          rowNo,
          label: clean(row.name),
          doc: {
            name:          clean(row.name),
            description:   clean(row.description),
            location:      clean(row.location),
            town:          clean(row.town),
            county:        clean(row.county),
            country:       clean(row.country) || "Kenya",
            currency:      clean(row.currency).toUpperCase() || "KES",
            assignedAgent: agent.doc?._id || null,
            owner:         owner.doc?._id || null,
            launchDate:    parseDateCell(row.launchDate, "Launch Date"),
            targetUnits:   optionalNonNegative(row.targetUnits, "Target Units"),
            targetValue:   optionalNonNegative(row.targetValue, "Target Value"),
            status,
            notes:         clean(row.notes),
            createdBy:     userId,
            updatedBy:     userId,
          },
        });
      } catch (err) {
        failed.push({ row: rowNo, name: row.name || "", error: err.message });
      }
    });

    const successful = await insertCandidates({
      Model: SaleProject, business, prefix: "PRJ", numberField: "projectNumber", labelField: "name", candidates, failed,
      buildDoc: (v) => v.doc,
    });

    failed.sort((a, b) => a.row - b.row);
    res.status(200).json({ successful, failed, total: rows.length, skippedDuplicates });
  } catch (err) {
    next(err);
  }
};

// ── Leads bulk import ─────────────────────────────────────────────────────────

const bulkImportLeadsHandler = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const rows     = req.body;
    const countError = checkRowCount(rows, "leads");
    if (countError) return next(createError(400, countError));

    // Sources and pipeline stages are the built-ins plus the company's own (Sale Settings); "converted" is
    // never importable — a lead becomes converted only by turning it into a buyer.
    const [settings, agentRefs] = await Promise.all([
      SaleSettings.findOne({ business }).select("leadSources pipelineStages").lean(),
      rows.some((r) => !isBlank(r?.agent)) ? loadRefs(SaleAgent, business, "agentNumber", "fullName", { status: "active" }) : null,
    ]);
    const allowedSources = new Set([
      ...BUYER_SOURCES,
      ...(settings?.leadSources ?? []).filter((s) => s.isActive !== false).map((s) => sourceValue(s.name)),
    ]);
    const allowedStatuses = new Set([
      ...LEAD_STATUSES.filter((s) => s !== "converted"),
      ...(settings?.pipelineStages ?? []).map((s) => sourceValue(s.name)),
    ]);

    const failed = [];
    const validRows = [];
    rows.forEach((raw, i) => {
      const row = raw && typeof raw === "object" ? raw : {};
      try {
        if (isBlank(row.fullName)) throw new Error("Full Name is required");
        takePhone(row, "phone", "Phone", { allowInternational: true });
        if (isBlank(row.phone) && isBlank(row.email)) throw new Error("Phone or Email is required to follow up a lead");
        const source = isBlank(row.source) ? "walk_in" : sourceValue(row.source);
        if (!allowedSources.has(source)) throw new Error(`Invalid Source: ${row.source} (add it in Sale Settings first)`);
        const status = isBlank(row.status) ? "new" : sourceValue(row.status);
        if (status === "converted") throw new Error("Status cannot be converted - import the person as a buyer instead");
        if (!allowedStatuses.has(status)) throw new Error(`Invalid Status: ${row.status} (a built-in stage or one from Sale Settings)`);
        const budgetMin = optionalNonNegative(row.budgetMin, "Budget Min") ?? 0;
        const budgetMax = optionalNonNegative(row.budgetMax, "Budget Max") ?? 0;
        if (budgetMax > 0 && budgetMin > budgetMax) throw new Error("Budget Min cannot be more than Budget Max");
        const agent = resolveRef(agentRefs, row.agent, "Agent", "agent number (e.g. AGT001)");
        if (agent.error) throw new Error(`${agent.error} or inactive`);
        Object.assign(row, {
          source, status, budgetMin, budgetMax,
          agentId: agent.doc?._id || null,
          nextFollowUpDate: parseDateCell(row.nextFollowUpDate, "Next Follow-up Date"),
        });
        // Leads have no ID number: duplicates are matched on phone, else email
        validRows.push({ row, rowNo: i + 1, key: contactKey({ phone: row.phone, email: row.email }), label: clean(row.fullName) });
      } catch (err) {
        failed.push({ row: i + 1, fullName: row.fullName || "", error: err.message });
      }
    });

    const { candidates, skippedDuplicates } = await splitContactDuplicates({
      Model: SaleLead, business, numberField: "leadNumber", labelField: "fullName", validRows, failed,
    });
    const successful = await insertCandidates({
      Model: SaleLead, business, prefix: "LDR", numberField: "leadNumber", labelField: "fullName", candidates, failed,
      buildDoc: ({ row }) => ({
        fullName:         clean(row.fullName),
        phone:            clean(row.phone),
        email:            clean(row.email).toLowerCase(),
        source:           row.source,
        status:           row.status,
        // An own-records-only sales agent's imported leads are always their own (same rule as createLead).
        assignedAgent:    req.saleAgentId || row.agentId,
        budgetMin:        row.budgetMin,
        budgetMax:        row.budgetMax,
        nextFollowUpDate: row.nextFollowUpDate,
        lostReason:       row.status === "lost" ? clean(row.lostReason) : "",
        notes:            clean(row.notes),
        createdBy:        userId,
        updatedBy:        userId,
      }),
    });

    failed.sort((a, b) => a.row - b.row);
    res.status(200).json({ successful, failed, total: rows.length, skippedDuplicates });
  } catch (err) {
    next(err);
  }
};

// Only one import of each kind per business at a time: duplicate detection reads existing rows before inserting,
// so two overlapping uploads of the same file would otherwise both insert. (Single API process; the guard is in-memory.)
const runningImports = new Set();
export const withImportLock = (kind, handler) => async (req, res, next) => {
  let key;
  try {
    key = `${resolveActiveBusinessId(req)}:${kind}`;
  } catch (err) {
    return next(err);
  }
  if (runningImports.has(key)) {
    return next(createError(409, "An import is already running for this business - wait for it to finish, then try again"));
  }
  runningImports.add(key);
  try {
    await handler(req, res, next);
  } finally {
    runningImports.delete(key);
  }
};

export const bulkImportListings = withImportLock("listings", bulkImportListingsHandler);
export const bulkImportBuyers = withImportLock("buyers", bulkImportBuyersHandler);
export const bulkImportOwners = withImportLock("owners", bulkImportOwnersHandler);
export const bulkImportAgents = withImportLock("agents", bulkImportAgentsHandler);
export const bulkImportProjects = withImportLock("projects", bulkImportProjectsHandler);
export const bulkImportLeads = withImportLock("leads", bulkImportLeadsHandler);
