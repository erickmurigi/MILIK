// Where to send someone who opens a module (or a page in it) that their rights don't cover.
// Opening a module always goes to its dashboard first, but a role can leave the dashboard off
// (a POS cashier has the till, not the stock overview). Instead of bouncing them back to the
// module chooser, take them to the first page in that module they CAN open — in this order.
// Each entry: [route, resource]. Kept to each module's main list pages; order = most useful first.
import { hasCompanyPermission } from "./permissions";
import PAGE_INDEX from "./pageIndex.generated";
import { canOpenPage } from "./pageAccess";

const pageByPath = new Map(PAGE_INDEX.map((p) => [p.path, p]));

/** Would this route's guard let the user in? Routes not in the index (with :ids) count as allowed. */
export const canOpenRoute = (user, company, route = "") => {
  const page = pageByPath.get(String(route).split("?")[0]);
  return page ? canOpenPage(page, user, company) : true;
};

const MODULE_LANDINGS = {
  inventory: [
    ["/inventory/dashboard", "inv-dashboard"],
    ["/pos/terminal", "pos-terminal"],
    ["/pos/sales", "pos-sales"],
    ["/pos/sessions", "pos-sessions"],
    ["/inventory/credit-customers", "pos-credit"],
    ["/inventory/cash-differences", "pos-shortages"],
    ["/inventory/products", "inv-products"],
    ["/inventory/stock-movements", "inv-stock"],
    ["/inventory/purchase-orders", "inv-purchase-orders"],
    ["/inventory/transfers", "inv-transfers"],
    ["/inventory/stock-takes", "inv-stock-takes"],
    ["/inventory/valuation", "inv-reports"],
    ["/inventory/suppliers", "inv-suppliers"],
    ["/inventory/tills", "inv-tills"],
    ["/inventory/locations", "inv-locations"],
    ["/inventory/categories", "inv-categories"],
  ],
  carwash: [
    ["/carwash/dashboard", "carwash-dashboard"],
    ["/carwash/jobs", "carwash-jobs"],
    ["/carwash/payments", "carwash-payments"],
    ["/carwash/customers", "carwash-loyalty"],
    ["/carwash/expenses", "carwash-expenses"],
    ["/carwash/reports", "carwash-reports"],
  ],
  clients: [
    ["/clients/dashboard", "clientReports"],
    ["/clients/invoices", "clientInvoices"],
    ["/clients/receipts", "clientReceipts"],
    ["/clients/contracts", "clientContracts"],
    ["/clients/quotes", "clientQuotes"],
    ["/clients/collections", "clientCollections"],
    ["/clients/revenue", "clientRevenue"],
  ],
  legal: [
    ["/legal/dashboard", "legalReports"],
    ["/legal/matters", "legalMatters"],
    ["/legal/conflicts", "legalConflicts"],
  ],
};

/** First page in `moduleKey` this user may view, other than `skipPath`; null when there is none. */
export const moduleLandingRoute = (user, company, moduleKey, skipPath = "") => {
  const list = MODULE_LANDINGS[moduleKey];
  if (!list) return null;
  const hit = list.find(([route, resource]) =>
    route !== skipPath && hasCompanyPermission(user, company, resource, "view", moduleKey));
  return hit ? hit[0] : null;
};

/** `route` when the user may open it, else the first page in that module they can (a cashier's
 *  Inventory dashboard → the till), else `route` unchanged (the guard then decides). */
export const openableRoute = (user, company, route, moduleKey) => {
  if (!route || canOpenRoute(user, company, route)) return route;
  return moduleLandingRoute(user, company, moduleKey, String(route).split("?")[0]) || route;
};
