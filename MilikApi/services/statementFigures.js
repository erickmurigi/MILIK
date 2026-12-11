// The headline figures of a landlord statement (Dec 2026). "Approve & close" compares the figures
// the checker reviewed with the ones closing will post: closing regenerates the statement at its
// cut-off, so anything recorded since the draft was generated (a receipt, a voucher) moves them.
// If any of these differ, nothing is posted until the checker has seen the new figures.
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const FIELDS = [
  ["rentBilled", "Rent billed", (s) => s.totalRentInvoiced],
  ["collected", "Collected", (s) => s.totalCollections],
  ["deductions", "Deductions", (s) => s.totalDeductions],
  ["netToLandlord", "Net to landlord", (s) => s.netStatement],
  ["tenantBalances", "Tenant balances C/F", (s) => s.closingBalance],
];

export const STATEMENT_FIGURE_FIELDS = FIELDS.map(([key, label]) => ({ key, label }));

export const statementFiguresOf = (summary) =>
  Object.fromEntries(FIELDS.map(([key, , get]) => [key, r2(get(summary || {}))]));

// [{ key, label, before, after }] for every figure that moved by a cent or more
export const changedStatementFigures = (before = {}, after = {}) =>
  FIELDS.filter(([key]) => Math.abs(r2(before?.[key]) - r2(after?.[key])) >= 0.01).map(([key, label]) => ({
    key,
    label,
    before: r2(before?.[key]),
    after: r2(after?.[key]),
  }));
