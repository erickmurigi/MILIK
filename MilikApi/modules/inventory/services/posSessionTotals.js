import POSSale from "../models/POSSale.js";
import POSTillMovement from "../models/POSTillMovement.js";
import POSReturn from "../models/POSReturn.js";

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Live totals for a till session, worked out from its sales and cash movements. Used by the
 * close (inside its transaction) and by the X-read, so an open session's reading shows the real
 * takings — the totals stored on the session row are only filled in when it closes.
 */
export async function computeSessionTotals(session, txn = null) {
  const salesQ = POSSale.aggregate([
    { $match: { business: session.business, session: session._id } },
    {
      $facet: {
        payments: [
          { $match: { status: "completed" } },
          { $unwind: "$payments" },
          { $group: { _id: "$payments.method", total: { $sum: "$payments.amount" } } },
        ],
        sales: [
          { $match: { status: "completed" } },
          { $group: { _id: null, totalSales: { $sum: "$grandTotal" }, salesCount: { $sum: 1 } } },
        ],
        voids: [{ $match: { status: "voided" } }, { $count: "count" }],
        // one shared drawer, several PIN cashiers: what each person rang up
        byCashier: [
          { $match: { status: { $in: ["completed", "voided"] } } },
          { $group: {
            _id: "$cashier",
            salesCount: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } },
            totalSales: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, "$grandTotal", 0] } },
            cashSales: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, {
              $sum: { $map: { input: { $filter: { input: "$payments", cond: { $eq: ["$$this.method", "cash"] } } }, in: "$$this.amount" } },
            }, 0] } },
            voidCount: { $sum: { $cond: [{ $eq: ["$status", "voided"] }, 1, 0] } },
            label: { $max: "$cashierName" }, // "Milik Admin" for the built-in admin (no user record)
          } },
        ],
      },
    },
  ]);
  const movesQ = POSTillMovement.find({ business: session.business, session: session._id });
  // refunds paid out of this till (customer returns)
  const refundsQ = POSReturn.aggregate([
    { $match: { business: session.business, session: session._id } },
    { $unwind: "$refunds" },
    { $group: { _id: "$refunds.method", total: { $sum: "$refunds.amount" }, returns: { $addToSet: "$_id" } } },
  ]);
  if (txn) { salesQ.session(txn); movesQ.session(txn); refundsQ.session(txn); }
  // inside the close's transaction the three run one after the other (a session can't run operations in parallel)
  const [[facet], movements, refundRows] = txn
    ? [await salesQ, await movesQ.lean(), await refundsQ]
    : await Promise.all([salesQ, movesQ.lean(), refundsQ]);
  const refundsByMethod = Object.fromEntries(refundRows.map((r) => [r._id, round2(r.total)]));
  const totalRefunds = round2(refundRows.reduce((s, r) => s + r.total, 0));
  const refundCount = new Set(refundRows.flatMap((r) => r.returns.map(String))).size;
  const cashRefunds = round2(refundsByMethod.cash ?? 0);

  const byMethod = Object.fromEntries((facet?.payments ?? []).map((r) => [r._id, round2(r.total)]));
  const totalCash = round2(byMethod.cash ?? 0);
  const totalCashIn = round2(movements.filter((m) => m.type === "cash_in").reduce((s, m) => s + m.amount, 0));
  const totalCashOut = round2(movements.filter((m) => m.type === "cash_out").reduce((s, m) => s + m.amount, 0));
  return {
    totalSales: round2(facet?.sales?.[0]?.totalSales ?? 0),
    salesCount: facet?.sales?.[0]?.salesCount ?? 0,
    totalVoids: facet?.voids?.[0]?.count ?? 0,
    totalCash,
    totalMpesa: round2(byMethod.mpesa ?? 0),
    totalCard: round2(byMethod.card ?? 0),
    totalCredit: round2(byMethod.credit ?? 0),
    byMethod,
    totalCashIn,
    totalCashOut,
    totalRefunds,
    refundsByMethod,
    refundCount,
    cashRefunds,
    netSales: round2((facet?.sales?.[0]?.totalSales ?? 0) - totalRefunds),
    expectedCash: round2(Number(session.openingFloat || 0) + totalCash + totalCashIn - totalCashOut - cashRefunds),
    movements,
    byCashier: (facet?.byCashier ?? []).map((r) => ({
      cashier: r._id ? String(r._id) : null,
      salesCount: r.salesCount,
      totalSales: round2(r.totalSales),
      cashSales: round2(r.cashSales),
      voidCount: r.voidCount,
      ...(r.label ? { label: r.label } : {}),
    })),
  };
}
