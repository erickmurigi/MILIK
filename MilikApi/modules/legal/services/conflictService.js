// Conflict check: searches every client and every party on every matter (open or closed) for the names
// about to be taken on, and decides whether acting would be a conflict.
//
// The side of each searched name matters:
//   - our side (the client) matching an existing client      -> related: we act for them already
//   - our side matching someone on the OTHER side of a matter -> conflict: we were against them
//   - other side matching an existing client or our side      -> conflict: we'd act against our own client
//   - other side matching the other side of an old matter     -> related: we've faced them before
import Client from "../../clients/models/Client.js";
import LegalMatter from "../models/LegalMatter.js";
import LegalConflictCheck from "../models/LegalConflictCheck.js";
import { createError } from "../../../utils/error.js";
import { escapeRegex } from "../../../utils/escapeRegex.js";
import { candidatePrefixes, compareNames, nameKey, nameTokens, POSSIBLE_MATCH, STRONG_MATCH } from "./nameMatch.js";

const SIDES = ["ours", "opposing", "neutral"];
const MAX_TERMS = 30;
const MAX_HITS = 60;
const CANDIDATE_LIMIT = 500;

const clean = (v, max = 120) => String(v ?? "").trim().slice(0, max);
const cleanId = (v) => String(v ?? "").replace(/\s+/g, "").toUpperCase().slice(0, 30);

export const sanitizeTerms = (raw = []) => {
  if (!Array.isArray(raw) || !raw.length) throw createError(400, "Enter at least one name to search");
  if (raw.length > MAX_TERMS) throw createError(400, `At most ${MAX_TERMS} names in one search`);
  const terms = raw.map((t) => {
    const name = clean(t?.name);
    if (!name) throw createError(400, "Every name in the search needs a name");
    if (!nameTokens(name).length) throw createError(400, `"${name}" has no searchable words`);
    return {
      name,
      side: SIDES.includes(t?.side) ? t.side : "opposing",
      idNumber: cleanId(t?.idNumber),
      taxPin: cleanId(t?.taxPin),
      key: nameKey(name),
    };
  });
  return terms;
};

const kindFor = (termSide, recordSide) => {
  if (termSide === "neutral" || recordSide === "neutral") return "related";
  return termSide === recordSide ? "related" : "conflict";
};

const PARTY_SIDE_LABEL = { ours: "on our client's side", opposing: "on the other side", neutral: "involved" };

const fetchCandidates = async (business, terms, excludeMatter) => {
  const allTokens = [...new Set(terms.flatMap((t) => nameTokens(t.name)))];
  const prefixes = candidatePrefixes(allTokens);
  const ids = terms.map((t) => t.idNumber).filter(Boolean);
  const pins = terms.map((t) => t.taxPin).filter(Boolean);

  const wordRegexes = prefixes.map((p) => new RegExp(`(^|[^a-z0-9])${escapeRegex(p)}`, "i"));
  const clientOr = [
    ...(wordRegexes.length ? [{ name: { $in: wordRegexes } }, { tradingName: { $in: wordRegexes } }] : []),
    ...(ids.length ? [{ idNumber: { $in: ids } }] : []),
    ...(pins.length ? [{ taxPin: { $in: pins } }] : []),
  ];
  const matterOr = [
    ...(prefixes.length ? [{ nameTokens: { $in: prefixes.map((p) => new RegExp(`^${escapeRegex(p)}`)) } }] : []),
    ...(ids.length ? [{ "parties.idNumber": { $in: ids } }] : []),
    ...(pins.length ? [{ "parties.taxPin": { $in: pins } }] : []),
  ];

  const [clients, matters] = await Promise.all([
    clientOr.length
      ? Client.find({ business, $or: clientOr }).select("name tradingName clientCode idNumber taxPin status").limit(CANDIDATE_LIMIT).lean()
      : [],
    matterOr.length
      ? LegalMatter.find({ business, $or: matterOr, ...(excludeMatter ? { _id: { $ne: excludeMatter } } : {}) })
        .select("matterNumber title status parties").limit(CANDIDATE_LIMIT).lean()
      : [],
  ]);
  return { clients, matters };
};

const scoreRecord = (term, termTokens, { name, altName, idNumber, taxPin }) => {
  const reasons = [];
  let score = Math.max(compareNames(termTokens, name), altName ? compareNames(termTokens, altName) : 0);
  if (score >= POSSIBLE_MATCH) reasons.push("name");
  if (term.idNumber && idNumber && term.idNumber === idNumber) { score = 1; reasons.push("ID number"); }
  if (term.taxPin && taxPin && term.taxPin === taxPin) { score = 1; reasons.push("KRA PIN"); }
  return { score, reasons };
};

export const findConflicts = async (business, terms, { excludeMatter = null } = {}) => {
  const { clients, matters } = await fetchCandidates(business, terms, excludeMatter);
  const hits = [];

  for (const term of terms) {
    const tokens = nameTokens(term.name);
    for (const c of clients) {
      const { score, reasons } = scoreRecord(term, tokens, { name: c.name, altName: c.tradingName, idNumber: c.idNumber, taxPin: c.taxPin });
      if (score < POSSIBLE_MATCH) continue;
      const kind = kindFor(term.side, "ours");
      hits.push({
        term: term.name, kind, source: "client", refId: c._id, label: c.name,
        detail: `${kind === "conflict" ? "Is our client" : "Existing client"}${c.clientCode ? ` ${c.clientCode}` : ""}`,
        score, reasons,
      });
    }
    for (const m of matters) {
      for (const p of m.parties || []) {
        const { score, reasons } = scoreRecord(term, tokens, p);
        if (score < POSSIBLE_MATCH) continue;
        hits.push({
          term: term.name, kind: kindFor(term.side, p.side), source: "party", refId: p._id, matterId: m._id, label: p.name,
          detail: `${String(p.role || "party").replace(/_/g, " ")}, ${PARTY_SIDE_LABEL[p.side] || "involved"}, in ${m.matterNumber} ${m.title}${m.status === "closed" ? " (closed)" : ""}`,
          score, reasons,
        });
      }
    }
  }

  hits.sort((a, b) => (a.kind === b.kind ? b.score - a.score : a.kind === "conflict" ? -1 : 1));
  const conflicts = hits.filter((h) => h.kind === "conflict");
  const status = conflicts.some((h) => h.score >= STRONG_MATCH)
    ? "conflict"
    : conflicts.length ? "possible_conflict" : "clear";
  return { status, hits: hits.slice(0, MAX_HITS) };
};

export const runConflictCheck = async ({ business, terms: rawTerms, purpose = "", reference = "", userId = null, excludeMatter = null }) => {
  const terms = sanitizeTerms(rawTerms);
  const { status, hits } = await findConflicts(business, terms, { excludeMatter });
  return LegalConflictCheck.create({
    business, terms, hits, status, cleared: status === "clear",
    purpose: clean(purpose, 200), reference: clean(reference, 60), searchedBy: userId,
  });
};

export const overrideConflictCheck = async ({ business, id, reason, userId }) => {
  const text = clean(reason, 1000);
  if (text.length < 10) throw createError(400, "Give a reason of at least 10 characters for clearing this conflict");
  const check = await LegalConflictCheck.findOne({ _id: id, business });
  if (!check) throw createError(404, "Conflict check not found");
  if (check.cleared) throw createError(409, "This search is already cleared");
  if (check.matter) throw createError(409, "This search is already used by a matter");
  check.cleared = true;
  check.override = { by: userId, at: new Date(), reason: text };
  await check.save();
  return check;
};

// A matter may only use a cleared search that covered all of its names, ran recently and hasn't been used.
export const CHECK_VALID_DAYS = 30;

export const claimConflictCheck = async ({ business, checkId, matterId, names }) => {
  if (!checkId) throw createError(400, "Run a conflict check before opening the matter");
  const check = await LegalConflictCheck.findOne({ _id: checkId, business }).lean();
  if (!check) throw createError(404, "Conflict check not found");
  if (!check.cleared) throw createError(409, "This conflict check found a conflict that hasn't been cleared");
  if (check.matter && String(check.matter) !== String(matterId)) throw createError(409, "This conflict check was already used for another matter");
  if (Date.now() - new Date(check.createdAt).getTime() > CHECK_VALID_DAYS * 86400000) {
    throw createError(409, `This conflict check is older than ${CHECK_VALID_DAYS} days. Run a new one.`);
  }
  const searched = new Set(check.terms.map((t) => t.key));
  const missing = names.filter((n) => !searched.has(nameKey(n)));
  if (missing.length) throw createError(409, `Not covered by the conflict check: ${missing.join(", ")}. Run the check again with these names.`);

  // Atomic claim: two matters racing for one search, only one wins.
  const claimed = await LegalConflictCheck.findOneAndUpdate(
    { _id: checkId, business, cleared: true, matter: { $in: [null, matterId] } },
    { $set: { matter: matterId } },
    { new: true }
  );
  if (!claimed) throw createError(409, "This conflict check was already used for another matter");
  return claimed;
};

export const releaseConflictCheck = (business, checkId, matterId) =>
  LegalConflictCheck.updateOne({ _id: checkId, business, matter: matterId }, { $set: { matter: null } });
