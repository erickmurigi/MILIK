// The built-in Milik admin login has no user record (its id is "milik-admin"), so it can hold no till
// PIN and can't be stored as a sale's cashier. Its sales, voids, returns and shifts are stamped with
// this label instead, and fillActor() shows it wherever the person would be, so every screen (web,
// phone, receipts) reads "Milik Admin" rather than a blank.
import { currentUserId } from "./inventoryScope.js";

export const BUILT_IN_ADMIN_LABEL = "Milik Admin";

/** "Milik Admin" when the built-in admin is acting with no PIN cashier signed in, else "". */
export const builtInAdminLabel = (req, pinCashier = null) =>
  (!pinCashier && req.user?.isSystemAdmin && !currentUserId(req) ? BUILT_IN_ADMIN_LABEL : "");

/** For each [field, labelField]: a record with no person but a label shows the label as that person. */
export const fillActor = (doc, pairs) => {
  if (!doc) return doc;
  for (const [field, label] of pairs) {
    if (!doc[field] && doc[label]) doc[field] = { name: doc[label], surname: doc[label] };
  }
  return doc;
};
export const SALE_ACTORS = [["cashier", "cashierName"], ["voidedBy", "voidedByName"]];
export const SESSION_ACTORS = [["openedBy", "openedByName"], ["closedBy", "closedByName"]];
export const RETURN_ACTORS = [["createdBy", "createdByName"]];
