import mongoose from "mongoose";
import { computeSessionTotals } from "../services/posSessionTotals.js";
import POSTillMovement from "../models/POSTillMovement.js";
import POSSession from "../models/POSSession.js";
import { createError } from "../../../utils/error.js";
import { resolveActiveBusinessId, currentUserId } from "../services/inventoryScope.js";
import { canSeeExpectedCash } from "../services/posBlindClose.js";
import { runInvTransaction } from "../services/stockLedger.js";
import {
  postTillMovementLedger, refreshInvBalances, tillMovementAccountFilter, resolvePaymentAccounts,
} from "../services/inventoryAccountingService.js";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import User from "../../../models/User.js";
import { readCashier } from "../services/posPins.js";
import { assertBranch } from "../services/posBranches.js";

export const listMovements = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter   = { business };

    if (req.query.session && mongoose.Types.ObjectId.isValid(String(req.query.session))) {
      filter.session = String(req.query.session);
    }
    if (req.query.till && mongoose.Types.ObjectId.isValid(String(req.query.till))) {
      filter.till = String(req.query.till);
    }
    if (req.query.type) filter.type = String(req.query.type);

    const movements = await POSTillMovement.find(filter)
      .populate("till", "name")
      .populate("createdBy", "name username")
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();

    res.json({ success: true, data: movements, total: movements.length });
  } catch (err) { next(err); }
};

// The accounts a cash in / out may name as its other side (bank, expense, owner…), for the till's picker.
export const listMovementAccounts = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const type = req.query.type === "cash_in" ? "cash_in" : "cash_out";
    const { cash: cashAccId } = await resolvePaymentAccounts(business, ["cash"]);
    const rows = await ChartOfAccount.find({ ...tillMovementAccountFilter(business, type), _id: { $ne: cashAccId } })
      .select("code name type").sort({ type: 1, code: 1 }).limit(300).lean();
    res.json({ success: true, data: rows });
  } catch (err) { next(err); }
};

const _postMovement = async (req, res, next, type) => {
  try {
    const business = resolveActiveBusinessId(req);
    const pinCashier = await readCashier(req);          // the cashier signed in at the till by PIN, if any
    const userId   = pinCashier?.userId || currentUserId(req);
    const found    = await POSSession.findOne({ _id: req.params.id, business });
    if (!found)             throw createError(404, "Session not found");
    if (found.status !== "open") throw createError(400, "Session is already closed");
    if (!found.till)        throw createError(400, "Session has no associated till");
    await assertBranch(req, business, found.location);

    const amount = Math.round(Number(req.body.amount) * 100) / 100;
    if (!amount || amount <= 0 || !Number.isFinite(amount)) throw createError(400, "Amount must be a positive number");

    // The other side in the books: optional; without it the cash stays in the same cash account.
    let account = null;
    if (req.body.account) {
      if (!mongoose.isValidObjectId(String(req.body.account))) throw createError(400, "Choose a valid account");
      account = await ChartOfAccount.findOne({ ...tillMovementAccountFilter(business, type), _id: req.body.account }).select("_id code name").lean();
      if (!account) throw createError(400, type === "cash_out"
        ? "Cash out can go to a bank / cash account or an expense account only"
        : "Cash in can come from a bank / cash, owner's equity or loan account only");
    }

    // One transaction: stamp the till (a close running at the same moment either counts this movement
    // or refuses it as "closed"), check the drawer, record the movement and its book entry.
    const { movement, touched } = await runInvTransaction(async (txn) => {
      const stamped = await POSSession.updateOne({ _id: found._id, business, status: "open" }, { $set: { lastSaleAt: new Date() } }, { session: txn });
      if (!stamped.matchedCount) throw createError(400, "Session is already closed");

      if (type === "cash_out") {
        // live figure: the totals on the session row are only filled in at close
        const availableCash = (await computeSessionTotals(found, txn)).expectedCash;
        if (amount > availableCash + 0.009) {
          // under a blind close the cashier is not told what the drawer should hold
          const see = await canSeeExpectedCash(req, business);
          throw createError(400, see
            ? `Insufficient cash. Available: KES ${availableCash.toFixed(2)}, Requested: KES ${amount.toFixed(2)}`
            : "Insufficient cash in the till for that amount");
        }
      }

      const [created] = await POSTillMovement.create([{
        business,
        session:  found._id,
        till:     found.till,
        location: found.location,
        type,
        amount,
        account:   account?._id || null,
        reason:    req.body.reason ? String(req.body.reason).trim() : "",
        reference: req.body.reference ? String(req.body.reference).trim() : "",
        createdBy: userId,
        approvedBy: type === "cash_out" ? (req.posApprovals?.cashout?.userId || null) : null,
      }], { session: txn });

      const field = type === "cash_in" ? "totalCashIn" : "totalCashOut";
      await POSSession.updateOne({ _id: found._id }, { $inc: { [field]: amount } }, { session: txn });
      const accountIds = await postTillMovementLedger({ businessId: business, movement: created, sessionNumber: found.sessionNumber, userId, session: txn });
      return { movement: created, touched: accountIds };
    });
    await refreshInvBalances(business, touched);

    res.status(201).json({ success: true, data: movement });
  } catch (err) { next(err); }
};

export const cashIn  = (req, res, next) => _postMovement(req, res, next, "cash_in");
export const cashOut = (req, res, next) => _postMovement(req, res, next, "cash_out");

export const getXRead = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const session  = await POSSession.findOne({ _id: req.params.id, business })
      .populate("till", "name")
      .populate("location", "name")
      .populate("openedBy", "name username")
      .lean();
    if (!session) throw createError(404, "Session not found");

    // live figures from the sales themselves: the totals on the session row are only set at close
    // Blind close: while the shift is open a cashier sees counts only. Any money total (cash sales,
    // takings, refunds) would let them work out what the drawer should hold and make the count fit.
    const [movements, t, showExpected] = await Promise.all([
      POSTillMovement.find({ business, session: session._id })
        .populate("createdBy", "name username surname otherNames")
        .sort({ createdAt: 1 })
        .lean(),
      computeSessionTotals(session),
      session.status !== "open" || canSeeExpectedCash(req, business),
    ]);
    // who rang up what on this drawer (several PIN cashiers can share one session)
    const ids = t.byCashier.map((r) => r.cashier).filter(Boolean);
    const people = ids.length ? await User.find({ _id: { $in: ids } }).select("surname otherNames name username").lean() : [];
    const nameOf = new Map(people.map((u) => [String(u._id),
      [u.surname, u.otherNames].filter(Boolean).join(" ").trim() || u.name || u.username || "Staff"]));
    const byCashier = t.byCashier
      .map((r) => ({ ...r, name: r.cashier ? nameOf.get(r.cashier) || "Staff" : r.label || "Not recorded" }))
      .sort((a, b) => b.totalSales - a.totalSales);
    if (!showExpected) {
      return res.json({
        success: true,
        data: {
          session,
          movements,
          summary: {
            blind:        true,
            openingFloat: session.openingFloat,
            totalCashIn:  t.totalCashIn,
            totalCashOut: t.totalCashOut,
            salesCount:   t.salesCount,
            voidCount:    t.totalVoids,
            refundCount:  t.refundCount,
            // counts only while the shift is blind
            byCashier:    byCashier.map(({ cashier, name, salesCount, voidCount }) => ({ cashier, name, salesCount, voidCount })),
          },
        },
      });
    }

    res.json({
      success: true,
      data: {
        session,
        movements,
        summary: {
          openingFloat:  session.openingFloat,
          cashSales:     t.totalCash,
          totalCashIn:   t.totalCashIn,
          totalCashOut:  t.totalCashOut,
          expectedCash:  t.expectedCash,
          mpesaSales:    t.totalMpesa,
          cardSales:     t.totalCard,
          creditSales:   t.totalCredit,
          otherSales:    Object.fromEntries(Object.entries(t.byMethod).filter(([m]) => !["cash", "mpesa", "card", "credit"].includes(m))),
          totalSales:    t.totalSales,
          totalRefunds:  t.totalRefunds,
          refundsByMethod: t.refundsByMethod,
          refundCount:   t.refundCount,
          cashRefunds:   t.cashRefunds,
          netSales:      t.netSales,
          salesCount:    t.salesCount,
          voidCount:     t.totalVoids,
          byCashier,
          ...(session.status === "closed" ? { countedCash: session.closingFloat, cashVariance: session.cashVariance } : {}),
        },
      },
    });
  } catch (err) { next(err); }
};
