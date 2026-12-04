// The ledger rules every financial report shares.

// A reversed entry and its reversal are both counted, so they cancel out.
export const REPORT_LEDGER_STATUSES = ["approved", "reversed"];

// Older entries carry only amount + direction.
const side = (field, direction) => ({
  $cond: [
    { $gt: [`$${field}`, 0] }, `$${field}`,
    { $cond: [{ $eq: [{ $toLower: { $ifNull: ["$direction", ""] } }, direction] }, { $ifNull: ["$amount", 0] }, 0] },
  ],
});
export const debitExpr = side("debit", "debit");
export const creditExpr = side("credit", "credit");
