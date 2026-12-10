// Provisional vs final follows what was DONE to a statement, never a dropdown (Dec 2026).
// A draft is a provisional "as at" preview: it posts nothing and freezes nothing. Approving makes
// it final; processing (the only step that posts Landlord Payable and freezes Bal B/F) only ever
// takes an approved statement. Older statements saved with the dropdown's "provisional" default
// were approved and processed all the same, so they read as final too.
const FINAL_STATUSES = new Set(["approved", "sent", "revised"]);

// statement: a LandlordStatement (status draft/reviewed/approved/sent/revised) or a
// ProcessedStatement (always final — it can only be made from an approved statement).
export const isProcessedStatementDoc = (statement = {}) =>
  Boolean(statement?.sourceStatement || statement?.closedAt || statement?.cutoffAt);

export const statementTypeOf = (statement = {}) =>
  isProcessedStatementDoc(statement) || FINAL_STATUSES.has(String(statement?.status || "").toLowerCase())
    ? "final"
    : "provisional";

// "Final Statement", "Final Statement — Revised" (it replaces an earlier final one), or
// "Provisional Statement".
export const statementTypeTitle = (statement = {}) => {
  if (statementTypeOf(statement) === "provisional") return "Provisional Statement";
  return statement?.supersedesStatementId ? "Final Statement — Revised" : "Final Statement";
};

export default { statementTypeOf, statementTypeTitle, isProcessedStatementDoc };
