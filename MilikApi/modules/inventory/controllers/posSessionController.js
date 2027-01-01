import mongoose from "mongoose";
import POSSession from "../models/POSSession.js";
import POSSale from "../models/POSSale.js";
import POSTillMovement from "../models/POSTillMovement.js";
import InvTill from "../models/InvTill.js";
import { createError } from "../../../utils/error.js";
import { computeSessionTotals } from "../services/posSessionTotals.js";
import {
  resolveActiveBusinessId,
  currentUserId,
  dayRangeFilter,
} from "../services/inventoryScope.js";
import { nextSequenceNumber } from "../../../utils/sequenceService.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { round2 } from "../../../utils/math.js";
import { tallyCashCount, canSeeExpectedCash } from "../services/posBlindClose.js";
import InvPOSSettings from "../models/InvPOSSettings.js";
import {
  allowedGapOf, beyondGap, cleanVarianceReason, countOffError, reasonNeededError, alertCashDifference, VARIANCE_REASONS,
} from "../services/tillShortages.js";
import { assertBranch } from "../services/posBranches.js";
import { readCashier, subjectCan, hasApprovalToken, consumeApproval, personName } from "../services/posPins.js";
import { runInvTransaction } from "../services/stockLedger.js";
import { postSessionVarianceLedger, refreshInvBalances } from "../services/inventoryAccountingService.js";
import { dayStart } from "../services/inventoryScope.js";
import { builtInAdminLabel, fillActor, SESSION_ACTORS } from "../services/posActor.js";

// A shift still open from an earlier day (EAT) was forgotten: nobody counted the drawer at closing time.
// Its sales keep piling into yesterday's shift, so it's flagged everywhere until a manager closes it.
export const todayStartEAT = () => dayStart(new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10));
const isLeftOpen = (s, todayStart) => s?.status === "open" && s.openedAt && new Date(s.openedAt) < todayStart;

export const listSessions = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };

    if (req.query.status) filter.status = String(req.query.status).trim();
    if (req.query.location && mongoose.Types.ObjectId.isValid(String(req.query.location))) {
      filter.location = String(req.query.location);
    }
    if (req.query.till && mongoose.Types.ObjectId.isValid(String(req.query.till))) {
      filter.till = String(req.query.till);
    }
    if (req.query.openedBy && mongoose.Types.ObjectId.isValid(String(req.query.openedBy))) {
      filter.openedBy = String(req.query.openedBy);
    }
    const dayRange = dayRangeFilter({ from: req.query.from, to: req.query.to });
    if (dayRange) filter.openedAt = dayRange;
    const todayStart = todayStartEAT();
    if (req.query.leftOpen === "1") { filter.status = "open"; filter.openedAt = { ...(filter.openedAt || {}), $lt: todayStart }; }

    const limit = Math.min(Math.max(Number(req.query.limit || 30), 1), 1000);
    const page  = Math.max(Number(req.query.page || 1), 1);
    const skip  = (page - 1) * limit;

    // toolbar figures over the whole filter: sessions still open, and the net till difference of closed ones
    const aggMatch = { ...filter, business: new mongoose.Types.ObjectId(String(business)) };
    for (const k of ["location", "till", "openedBy"]) if (typeof aggMatch[k] === "string") aggMatch[k] = new mongoose.Types.ObjectId(aggMatch[k]);
    const [sessions, total, [agg], openIds] = await Promise.all([
      POSSession.find(filter)
        .populate("till",      "name")
        .populate("location",  "name type")
        .populate("openedBy",  "name username surname otherNames")
        .populate("closedBy",  "name username surname otherNames")
        .sort({ openedAt: -1, _id: -1 })
        .skip(skip).limit(limit).lean(),
      POSSession.countDocuments(filter),
      POSSession.aggregate([
        { $match: aggMatch },
        { $group: {
          _id: null,
          open: { $sum: { $cond: [{ $eq: ["$status", "open"] }, 1, 0] } },
          leftOpen: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "open"] }, { $lt: ["$openedAt", todayStart] }] }, 1, 0] } },
          variance: { $sum: { $cond: [{ $eq: ["$status", "closed"] }, { $ifNull: ["$cashVariance", 0] }, 0] } },
          sales: { $sum: { $ifNull: ["$totalSales", 0] } },
        } },
      ]),
      // open sessions only get their totals written at close, so their sales are counted live (below)
      POSSession.find({ ...filter, status: "open" }).distinct("_id"),
    ]);

    const live = openIds.length ? await POSSale.aggregate([
      { $match: { business: aggMatch.business, session: { $in: openIds }, status: "completed" } },
      { $group: { _id: "$session", totalSales: { $sum: "$grandTotal" }, salesCount: { $sum: 1 } } },
    ]) : [];
    const liveBy = new Map(live.map((r) => [String(r._id), r]));
    let liveSales = 0;
    for (const r of live) liveSales += r.totalSales;
    for (const ses of sessions) {
      ses.leftOpen = isLeftOpen(ses, todayStart);
      const l = ses.status === "open" ? liveBy.get(String(ses._id)) : null;
      if (l) { ses.totalSales = round2(l.totalSales); ses.salesCount = l.salesCount; }
    }
    const summary = { open: agg?.open || 0, leftOpen: agg?.leftOpen || 0, variance: round2(agg?.variance || 0), sales: round2((agg?.sales || 0) + liveSales) };

    sessions.forEach((s) => fillActor(s, SESSION_ACTORS));
    res.json({ success: true, data: sessions, total, page, pages: Math.ceil(total / limit), summary });
  } catch (err) { next(err); }
};

export const getSession = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const session  = await POSSession.findOne({ _id: req.params.id, business })
      .populate("till",     "name")
      .populate("location", "name type")
      .populate("openedBy", "name username")
      .populate("closedBy", "name username")
      .lean();
    if (!session) throw createError(404, "Session not found");
    res.json({ success: true, data: fillActor(session, SESSION_ACTORS) });
  } catch (err) { next(err); }
};

export const getActiveSession = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { location, till } = req.query;

    const filter = { business, status: "open" };

    if (till && mongoose.Types.ObjectId.isValid(String(till))) {
      filter.till = String(till);
    } else if (location && mongoose.Types.ObjectId.isValid(String(location))) {
      filter.location = String(location);
    } else {
      throw createError(400, "Valid till or location is required");
    }

    const session = await POSSession.findOne(filter)
      .populate("till",     "name")
      .populate("location", "name type")
      .populate("openedBy", "name username surname otherNames")
      .lean();
    if (session) session.leftOpen = isLeftOpen(session, todayStartEAT());
    fillActor(session, SESSION_ACTORS);

    res.json({ success: true, data: session || null });
  } catch (err) { next(err); }
};

export const openSession = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId   = currentUserId(req);
    const { till: tillId, openingFloat, notes } = req.body;

    if (!userId && !req.user?.isSystemAdmin) {
      throw createError(401, "User identity could not be determined. Please log in again.");
    }

    if (!tillId || !mongoose.Types.ObjectId.isValid(String(tillId))) {
      throw createError(400, "Valid till is required");
    }

    const float = Number(openingFloat || 0);
    if (float < 0) throw createError(400, "Opening float cannot be negative");

    const till = await InvTill.findOne({ _id: String(tillId), business, isActive: true }).lean();
    if (!till) throw createError(404, "Till not found or inactive");
    await assertBranch(req, business, till.location);

    const existing = await POSSession.findOne({ business, till: till._id, status: "open" }).lean();
    if (existing) throw createError(409, "There is already an open session for this till");

    // Claim the till atomically — two people pressing Open at once can't both get a session.
    const sessionId = new mongoose.Types.ObjectId();
    const claimed = await InvTill.findOneAndUpdate(
      { _id: till._id, business, $or: [{ openSession: null }, { openSession: { $exists: false } }] },
      { $set: { openSession: sessionId } },
      { new: true }
    ).select("_id").lean();
    if (!claimed) throw createError(409, "There is already an open session for this till");

    let session;
    try {
    const sessionNumber = await nextSequenceNumber(business, "pos_session", "SES");

    session = await POSSession.create({
      _id: sessionId,
      business,
      till:          till._id,
      location:      till.location,
      sessionNumber,
      openingFloat:  float,
      openedBy:      userId,
      ...(builtInAdminLabel(req) ? { openedByName: builtInAdminLabel(req) } : {}),
      openedAt:      new Date(),
      notes:         notes ? String(notes).trim() : "",
    });

    await POSTillMovement.create({
      business,
      session:   session._id,
      till:      till._id,
      location:  till.location,
      type:      "opening_float",
      amount:    float,
      reason:    "Session opened",
      createdBy: userId,
    });
    } catch (err) {
      await InvTill.updateOne({ _id: till._id, openSession: sessionId }, { $set: { openSession: null } });
      if (session) await POSSession.deleteOne({ _id: sessionId });
      throw err;
    }

    const populated = await POSSession.findById(session._id)
      .populate("till", "name")
      .populate("location", "name type")
      .populate("openedBy", "name username")
      .lean();

    res.status(201).json({ success: true, data: fillActor(populated, SESSION_ACTORS) });
  } catch (err) { next(err); }
};

export const closeSession = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    // who closed it: the PIN cashier at the till when one is signed in, else the signed-in account
    const closer   = await readCashier(req);
    const userId   = closer?.userId || currentUserId(req);
    const closerLabel = builtInAdminLabel(req, closer);
    const target   = await POSSession.findOne({ _id: req.params.id, business }).select("location").lean();
    if (target) await assertBranch(req, business, target.location);
    // A note-and-coin count, when given, is the closing figure; otherwise the single amount typed in.
    const counted = Array.isArray(req.body.cashCount) ? tallyCashCount(req.body.cashCount) : null;
    const closingFloat = counted ? counted.total : round2(Number(req.body.closingFloat ?? 0));
    if (!Number.isFinite(closingFloat) || closingFloat < 0) throw createError(400, "Counted cash cannot be negative");

    // Cash difference beyond the allowed gap (services/tillShortages.js): count again, then a reason and an
    // approval. Checked on the open shift before anything is claimed, so a refusal changes nothing but the
    // record of counts, and an approval is spent only on a close that goes ahead.
    const settings = await InvPOSSettings.findOne({ business }).select("cashDiffAllowed").lean();
    const allowed = allowedGapOf(settings);
    let diff = null; // { reason, note, approvedBy, approvedByName } when beyond the gap
    const openShift = await POSSession.findOne({ _id: req.params.id, business, status: "open" }).select("business sessionNumber openedAt openingFloat countAttempts").lean();
    if (openShift) {
      const preview = round2(closingFloat - (await computeSessionTotals(openShift)).expectedCash);
      if (beyondGap(preview, allowed)) {
        const short = preview < 0;
        const seesExpected = await canSeeExpectedCash(req, business);
        const gapText = seesExpected ? ` (${short ? "short" : "over"} by KES ${Math.abs(preview).toFixed(2)})` : "";
        if (req.body.recount !== true || !(openShift.countAttempts || []).length) {
          await POSSession.updateOne({ _id: openShift._id, business, status: "open" }, { $push: { countAttempts: { total: closingFloat, at: new Date(), by: userId || null } } });
          throw countOffError(`The count doesn't match the till${gapText}. Count the drawer again, note by note.`);
        }
        const reason = cleanVarianceReason(req.body.varianceReason, { short });
        const note = String(req.body.varianceNote || "").trim().slice(0, 500);
        if (!reason) throw reasonNeededError(`Still ${short ? "short" : "over"}${gapText}. Say why, and a manager must approve.`, short);
        if (reason === "other" && !note) throw createError(400, "Say what happened");
        const acting = closer?.subject || req.user;
        let approver = null;
        if (await subjectCan(req, acting, "pos-sessions", "variance")) {
          approver = { userId: closer?.userId || userId || null, name: closer?.name || closerLabel || personName(req.user) };
        } else {
          const askManager = () => Object.assign(createError(403, "Closing with a cash difference needs a manager"), { data: { code: "APPROVAL_REQUIRED", approvalAction: "cashDiff" } });
          if (!hasApprovalToken(req, "cashDiff")) throw askManager();
          approver = await consumeApproval(req, "cashDiff", { target: `${openShift.sessionNumber} ${short ? "short" : "over"} KES ${Math.abs(preview).toFixed(2)}` });
          if (!approver) throw askManager();
        }
        diff = { reason, note, approvedBy: approver.userId, approvedByName: approver.name };
      }
    }

    // One transaction: claim the session (a second click finds it closed), total it, record the
    // closing float and book any cash difference. A sale still in flight writes to this session row,
    // so it either lands before the totals or is refused as "session closed" — never missed.
    const { closed, touched } = await runInvTransaction(async (txn) => {
      const session = await POSSession.findOneAndUpdate(
        { _id: req.params.id, business, status: "open" },
        { $set: { status: "closed", closedBy: userId || null, closedAt: new Date(), ...(closerLabel ? { closedByName: closerLabel } : {}) } },
        { new: true, session: txn }
      );
      if (!session) {
        const exists = await POSSession.exists({ _id: req.params.id, business }).session(txn);
        throw createError(exists ? 400 : 404, exists ? "Session is already closed" : "Session not found");
      }

      const t = await computeSessionTotals(session, txn);
      const expectedCash = t.expectedCash;
      session.totalSales   = t.totalSales;
      session.salesCount   = t.salesCount;
      session.totalVoids   = t.totalVoids;
      session.totalCash    = t.totalCash;
      session.totalMpesa   = t.totalMpesa;
      session.totalCard    = t.totalCard;
      session.totalCredit  = t.totalCredit;
      session.totalCashIn  = t.totalCashIn;
      session.totalCashOut = t.totalCashOut;
      session.totalRefunds = t.totalRefunds;
      session.cashRefunds  = t.cashRefunds;
      session.closingFloat = closingFloat;
      if (counted) session.cashCount = counted.rows;
      session.expectedCash = expectedCash;
      session.cashVariance = round2(closingFloat - expectedCash);
      if (req.body.notes) session.notes = String(req.body.notes).trim();
      const v = session.cashVariance;
      session.countAttempts.push({ total: closingFloat, at: new Date(), by: userId || null });
      session.cashDiffAllowed = allowed;
      session.hasCashDiff = Math.abs(v) >= 0.01 ? true : undefined;
      if (diff) {
        session.varianceReason = diff.reason;
        session.varianceNote = diff.note;
        session.varianceApprovedBy = mongoose.isValidObjectId(String(diff.approvedBy || "")) ? diff.approvedBy : null;
        session.varianceApprovedByName = diff.approvedByName || "";
      }
      // a shortage beyond the gap waits for a manager (write off / charge the cashier); within it, the company's loss
      session.varianceDecision = v <= -0.01 ? (beyondGap(v, allowed) ? "pending" : "written_off") : "";
      await session.save({ session: txn });

      if (session.till) {
        const v = session.cashVariance;
        await POSTillMovement.create([{
          business,
          session:   session._id,
          till:      session.till,
          location:  session.location,
          type:      "closing_float",
          amount:    closingFloat,
          reason:    v === 0 ? "Session closed — balanced" :
                     v < 0  ? `Session closed — shortage of ${Math.abs(v).toFixed(2)}` :
                              `Session closed — overage of ${v.toFixed(2)}`,
          createdBy: userId,
        }], { session: txn });
      }

      const accountIds = await postSessionVarianceLedger({ businessId: business, posSession: session, userId, session: txn });
      return { closed: session, touched: accountIds };
    });

    if (closed.till) {
      await InvTill.updateOne({ _id: closed.till, business, openSession: closed._id }, { $set: { openSession: null } });
    }
    await refreshInvBalances(business, touched);

    const populated = await POSSession.findById(closed._id)
      .populate("till",     "name")
      .populate("location", "name type")
      .populate("openedBy", "name username")
      .populate("closedBy", "name username")
      .lean();

    if (beyondGap(closed.cashVariance, allowed)) {
      alertCashDifference({ business, session: closed, closerName: closer?.name || closerLabel || personName(req.user), closerId: userId });
    }
    if (Math.abs(closed.cashVariance) > 0.01) {
      logAuditEvent({
        req, company: business, actor: { id: userId },
        action: "inventory.pos.session_variance",
        category: "inventory",
        severity: "critical",
        targetType: "POSSession",
        targetId: closed._id,
        targetName: closed.sessionNumber,
        message: `Till ${closed.cashVariance < 0 ? "shortage" : "overage"} of KES ${Math.abs(closed.cashVariance).toLocaleString()} on session close${closed.varianceReason ? ` · ${VARIANCE_REASONS[closed.varianceReason]}${closed.varianceNote ? `: ${closed.varianceNote}` : ""} · approved by ${closed.varianceApprovedByName || "—"}` : ""}`,
        metadata: { expectedCash: closed.expectedCash, closingFloat, cashVariance: closed.cashVariance, allowed, counts: (closed.countAttempts || []).map((c) => c.total), reason: closed.varianceReason || "", approvedBy: closed.varianceApprovedBy || null },
      });
    }

    res.json({ success: true, data: fillActor(populated, SESSION_ACTORS) });
  } catch (err) { next(err); }
};
