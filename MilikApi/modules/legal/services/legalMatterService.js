// Matters: numbering, validation, opening (only against a cleared conflict check), editing, closing.
import mongoose from "mongoose";
import Client from "../../clients/models/Client.js";
import SequenceCounter from "../../../models/SequenceCounter.js";
import LegalMatter, { FEE_TYPES, MATTER_STATUSES, PARTY_ROLES, PARTY_SIDES } from "../models/LegalMatter.js";
import { createError } from "../../../utils/error.js";
import { escapeRegex } from "../../../utils/escapeRegex.js";
import { formatMatterNumber, getLegalSettings } from "./legalSettingsService.js";
import { claimConflictCheck, releaseConflictCheck } from "./conflictService.js";
import { assertCompanyUsers } from "./legalUsers.js";
import { nameKey, nameTokens } from "./nameMatch.js";

const bad = (message) => createError(400, message);
const text = (v, max = 200) => String(v ?? "").trim().slice(0, max);
const cleanId = (v) => String(v ?? "").replace(/\s+/g, "").toUpperCase().slice(0, 30);
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const MAX_PARTIES = 50;

// ─── Numbering ───────────────────────────────────────────────────────────────

// One running number per firm (per year when the firm restarts yearly). The area is a label in the
// number, not a separate series, so two matters can never share a sequence number.
export const nextMatterNumber = async (business, settings, practiceArea, date = new Date()) => {
  const n = settings.matterNumbering || {};
  const year = new Date(date).getFullYear();
  const key = `legal_matter_${business}${n.resetYearly === false ? "" : `_${year}`}`;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const counter = await SequenceCounter.findOneAndUpdate({ business, key }, { $inc: { sequence: 1 } }, { new: true, upsert: true });
    const number = formatMatterNumber({ ...n, area: practiceArea, date, seq: counter.sequence });
    if (!(await LegalMatter.exists({ business, matterNumber: number }))) return number;
  }
  throw createError(500, "Could not find a free matter number. Check the matter number settings.");
};

// ─── Validation ──────────────────────────────────────────────────────────────

const sanitizeParties = (raw = []) => {
  if (!Array.isArray(raw)) throw bad("Parties must be a list");
  if (raw.length > MAX_PARTIES) throw bad(`At most ${MAX_PARTIES} parties on a matter`);
  return raw.map((p) => {
    const name = text(p?.name, 120);
    if (!name || !nameTokens(name).length) throw bad("Every party needs a name");
    return {
      ...(isId(p?._id) ? { _id: p._id } : {}),
      name,
      side: PARTY_SIDES.includes(p?.side) ? p.side : "opposing",
      role: PARTY_ROLES.includes(p?.role) ? p.role : "other",
      idNumber: cleanId(p?.idNumber),
      taxPin: cleanId(p?.taxPin),
      phone: text(p?.phone, 30),
      representedBy: text(p?.representedBy, 120),
    };
  });
};

const sanitizeFee = (raw = {}) => {
  const type = FEE_TYPES.includes(raw?.type) ? raw.type : "hourly";
  const money = (v, label) => {
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n < 0) throw bad(`${label} can't be negative`);
    return Math.round(n * 100) / 100;
  };
  return { type, fixedAmount: money(raw?.fixedAmount, "Fixed fee"), estimate: money(raw?.estimate, "Fee estimate") };
};

const optionalDate = (v, label) => {
  if (v === null || v === undefined || v === "") return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad(`${label} is not a valid date`);
  return d;
};

const resolveTypeAndStage = (settings, practiceArea, matterTypeKey, stage) => {
  const area = (settings.practiceAreas || []).find((a) => a.code === practiceArea && a.active);
  if (!area) throw bad("Choose an active practice area");
  const type = (settings.matterTypes || []).find((t) => t.key === matterTypeKey && t.active);
  if (!type) throw bad("Choose an active matter type");
  if (type.practiceArea !== practiceArea) throw bad(`${type.name} belongs to a different practice area`);
  const stages = type.stages || [];
  if (stage && !stages.includes(stage)) throw bad(`"${stage}" is not a stage of ${type.name}`);
  return stage || stages[0] || "";
};

export const matterNameTokens = (clientName, parties = []) =>
  [...new Set([clientName, ...parties.map((p) => p.name)].flatMap((n) => nameTokens(n)))];

// ─── Open ────────────────────────────────────────────────────────────────────

export const openMatter = async ({ business, body = {}, userId }) => {
  const settings = await getLegalSettings(business);
  if (!isId(body.client)) throw bad("Choose the client");
  const client = await Client.findOne({ _id: body.client, business }).select("name status").lean();
  if (!client) throw bad("Client not found");
  if (["blacklisted", "churned"].includes(client.status)) throw bad(`${client.name} is ${client.status}. Reactivate the client first.`);

  const title = text(body.title, 200);
  if (!title) throw bad("Give the matter a title");
  const practiceArea = text(body.practiceArea, 8).toUpperCase();
  const matterType = text(body.matterType, 40);
  const stage = resolveTypeAndStage(settings, practiceArea, matterType, text(body.stage, 60));
  const parties = sanitizeParties(body.parties || []);

  const [responsible] = await assertCompanyUsers(business, [body.responsibleAdvocate], "Advocate in charge");
  if (!responsible) throw bad("Choose the advocate in charge");
  const team = await assertCompanyUsers(business, Array.isArray(body.team) ? body.team : [], "Team member");
  const [originating] = await assertCompanyUsers(business, [body.originatingAdvocate], "Originating advocate");

  const matterId = new mongoose.Types.ObjectId();
  const check = await claimConflictCheck({
    business, checkId: body.conflictCheck, matterId, names: [client.name, ...parties.map((p) => p.name)],
  });

  try {
    const openedAt = optionalDate(body.openedAt, "Opening date") || new Date();
    const matterNumber = await nextMatterNumber(business, settings, practiceArea, openedAt);
    const matter = await LegalMatter.create({
      _id: matterId,
      business,
      matterNumber,
      client: client._id,
      title,
      description: text(body.description, 2000),
      practiceArea,
      matterType,
      stage,
      court: {
        name: text(body.court?.name, 120), station: text(body.court?.station, 120),
        division: text(body.court?.division, 120), caseNumber: text(body.court?.caseNumber, 60),
      },
      parties,
      responsibleAdvocate: responsible,
      originatingAdvocate: originating || null,
      team: team.filter((id) => id !== responsible),
      feeArrangement: sanitizeFee(body.feeArrangement),
      limitationDate: optionalDate(body.limitationDate, "Limitation date"),
      fileLocation: { place: text(body.fileLocation?.place, 120), heldBy: null, updatedAt: body.fileLocation?.place ? new Date() : null },
      conflictChecks: [check._id],
      nameTokens: matterNameTokens(client.name, parties),
      openedAt,
      openedBy: userId,
    });
    return matter;
  } catch (error) {
    await releaseConflictCheck(business, check._id, matterId);
    throw error;
  }
};

// ─── Update ──────────────────────────────────────────────────────────────────

export const updateMatter = async ({ business, id, body = {}, userId }) => {
  const matter = await LegalMatter.findOne({ _id: id, business });
  if (!matter) throw createError(404, "Matter not found");
  if (matter.status === "closed") throw createError(409, "Reopen the matter before changing it");
  if (body.client !== undefined && String(body.client) !== String(matter.client)) {
    throw createError(409, "A matter's client can't change. Open a new matter for a different client.");
  }
  const settings = await getLegalSettings(business);

  if (body.title !== undefined) {
    const title = text(body.title, 200);
    if (!title) throw bad("Give the matter a title");
    matter.title = title;
  }
  if (body.description !== undefined) matter.description = text(body.description, 2000);

  if (body.practiceArea !== undefined || body.matterType !== undefined || body.stage !== undefined) {
    const practiceArea = body.practiceArea !== undefined ? text(body.practiceArea, 8).toUpperCase() : matter.practiceArea;
    const matterType = body.matterType !== undefined ? text(body.matterType, 40) : matter.matterType;
    matter.stage = resolveTypeAndStage(settings, practiceArea, matterType, body.stage !== undefined ? text(body.stage, 60) : matter.stage);
    matter.practiceArea = practiceArea;
    matter.matterType = matterType;
  }

  if (body.court !== undefined) {
    matter.court = {
      name: text(body.court?.name, 120), station: text(body.court?.station, 120),
      division: text(body.court?.division, 120), caseNumber: text(body.court?.caseNumber, 60),
    };
  }

  if (body.parties !== undefined) {
    const parties = sanitizeParties(body.parties);
    const client = await Client.findById(matter.client).select("name").lean();
    // A new name on the matter needs its own conflict search before it is added.
    const known = new Set([client?.name, ...matter.parties.map((p) => p.name)].map((n) => nameKey(n)));
    const added = parties.filter((p) => !known.has(nameKey(p.name))).map((p) => p.name);
    if (added.length) {
      const check = await claimConflictCheck({ business, checkId: body.conflictCheck, matterId: matter._id, names: added });
      if (!matter.conflictChecks.some((c) => String(c) === String(check._id))) matter.conflictChecks.push(check._id);
    }
    matter.parties = parties;
    matter.nameTokens = matterNameTokens(client?.name, parties);
  }

  if (body.responsibleAdvocate !== undefined) {
    const [responsible] = await assertCompanyUsers(business, [body.responsibleAdvocate], "Advocate in charge");
    if (!responsible) throw bad("Choose the advocate in charge");
    matter.responsibleAdvocate = responsible;
  }
  if (body.originatingAdvocate !== undefined) {
    const [originating] = await assertCompanyUsers(business, [body.originatingAdvocate], "Originating advocate");
    matter.originatingAdvocate = originating || null;
  }
  if (body.team !== undefined) {
    const team = await assertCompanyUsers(business, Array.isArray(body.team) ? body.team : [], "Team member");
    matter.team = team.filter((t) => t !== String(matter.responsibleAdvocate));
  }
  if (body.feeArrangement !== undefined) {
    matter.feeArrangement = { ...sanitizeFee(body.feeArrangement), rateOverrides: matter.feeArrangement?.rateOverrides || [] };
  }
  if (body.limitationDate !== undefined) matter.limitationDate = optionalDate(body.limitationDate, "Limitation date");
  if (body.status !== undefined) {
    if (!["open", "on_hold"].includes(body.status)) throw bad("Use Close matter to close it");
    matter.status = body.status;
  }

  matter.updatedBy = userId;
  await matter.save();
  return matter;
};

export const moveFile = async ({ business, id, place, heldBy, userId }) => {
  const [holder] = await assertCompanyUsers(business, [heldBy], "File holder");
  const matter = await LegalMatter.findOneAndUpdate(
    { _id: id, business },
    { $set: { fileLocation: { place: text(place, 120), heldBy: holder || null, updatedAt: new Date() }, updatedBy: userId } },
    { new: true }
  );
  if (!matter) throw createError(404, "Matter not found");
  return matter;
};

// ─── Close / reopen / delete ─────────────────────────────────────────────────

// Reasons a matter can't close yet. Unbilled time and disbursements, money held in the client account
// and diary entries without an outcome each add a check here as those parts ship.
export const matterCloseBlockers = async () => [];

export const closeMatter = async ({ business, id, notes, userId }) => {
  const matter = await LegalMatter.findOne({ _id: id, business });
  if (!matter) throw createError(404, "Matter not found");
  if (matter.status === "closed") throw createError(409, "This matter is already closed");
  const blockers = await matterCloseBlockers(matter);
  if (blockers.length) throw createError(409, `Can't close yet: ${blockers.join("; ")}`);
  matter.status = "closed";
  matter.closedAt = new Date();
  matter.closedBy = userId;
  matter.closingNotes = text(notes, 2000);
  matter.updatedBy = userId;
  await matter.save();
  return matter;
};

export const reopenMatter = async ({ business, id, userId }) => {
  const matter = await LegalMatter.findOneAndUpdate(
    { _id: id, business, status: "closed" },
    { $set: { status: "open", closedAt: null, closedBy: null, updatedBy: userId } },
    { new: true }
  );
  if (!matter) throw createError(409, "Only a closed matter can be reopened");
  return matter;
};

// Only for a matter opened in error: nothing may hang off it.
export const matterDeleteBlockers = async () => [];

export const deleteMatter = async ({ business, id }) => {
  const matter = await LegalMatter.findOne({ _id: id, business });
  if (!matter) throw createError(404, "Matter not found");
  const blockers = await matterDeleteBlockers(matter);
  if (blockers.length) throw createError(409, `Can't delete: ${blockers.join("; ")}. Close the matter instead.`);
  await LegalMatter.deleteOne({ _id: matter._id, business });
  return matter;
};

// ─── Read ────────────────────────────────────────────────────────────────────

const USER_FIELDS = "surname otherNames email";

export const listMatters = async ({ business, query = {}, page = 1, limit = 50 }) => {
  const filter = { business };
  const status = String(query.status || "active");
  if (status === "active") filter.status = { $in: ["open", "on_hold"] };
  else if (MATTER_STATUSES.includes(status)) filter.status = status;
  // "all" → no status filter
  if (query.practiceArea) filter.practiceArea = String(query.practiceArea).toUpperCase();
  if (isId(query.advocate)) filter.$or = [{ responsibleAdvocate: query.advocate }, { team: query.advocate }];
  if (isId(query.client)) filter.client = query.client;

  const search = text(query.search, 80);
  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    const tokens = nameTokens(search);
    const clientIds = await Client.find({ business, $or: [{ name: rx }, { tradingName: rx }, { clientCode: rx }] }).distinct("_id");
    const searchOr = [
      { matterNumber: rx },
      { title: rx },
      { "court.caseNumber": rx },
      ...(clientIds.length ? [{ client: { $in: clientIds } }] : []),
      ...(tokens.length ? [{ nameTokens: { $all: tokens } }] : []),
    ];
    filter.$and = [...(filter.$and || []), { $or: searchOr }];
  }

  const [rows, total] = await Promise.all([
    LegalMatter.find(filter)
      .select("matterNumber title client practiceArea matterType stage status court.caseNumber court.name responsibleAdvocate openedAt closedAt limitationDate")
      .sort({ openedAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("client", "name clientCode phone")
      .populate("responsibleAdvocate", USER_FIELDS)
      .lean(),
    LegalMatter.countDocuments(filter),
  ]);
  return { rows, total, page, limit, pages: Math.max(Math.ceil(total / limit), 1) };
};

export const getMatter = async ({ business, id }) => {
  const matter = await LegalMatter.findOne({ _id: id, business })
    .populate("client", "name clientCode phone email taxPin idNumber clientType status")
    .populate("responsibleAdvocate", USER_FIELDS)
    .populate("originatingAdvocate", USER_FIELDS)
    .populate("team", USER_FIELDS)
    .populate("fileLocation.heldBy", USER_FIELDS)
    .populate("openedBy", USER_FIELDS)
    .populate("closedBy", USER_FIELDS)
    .populate({ path: "conflictChecks", select: "status cleared override createdAt searchedBy terms hits", populate: { path: "searchedBy override.by", select: USER_FIELDS } })
    .lean();
  if (!matter) throw createError(404, "Matter not found");
  return matter;
};
