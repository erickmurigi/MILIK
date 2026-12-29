import POSSale from "../models/POSSale.js";
import POSTillMovement from "../models/POSTillMovement.js";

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
      },
    },
  ]);
  const movesQ = POSTillMovement.find({ business: session.business, session: session._id });
  if (txn) { salesQ.session(txn); movesQ.session(txn); }
  const [[facet], movements] = await Promise.all([salesQ, movesQ.lean()]);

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
    expectedCash: round2(Number(session.openingFloat || 0) + totalCash + totalCashIn - totalCashOut),
    movements,
  };
}
