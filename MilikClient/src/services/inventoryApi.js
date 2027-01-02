import { adminRequests } from "../utils/requestMethods";

const unwrap = (response) => response?.data?.data ?? response?.data;

export const inventoryApi = {
  // Locations
  listLocations:    (p = {}, o = {}) => adminRequests.get("/inventory/locations", { params: p, signal: o.signal }).then(unwrap),
  createLocation:   (b)      => adminRequests.post("/inventory/locations", b).then(unwrap),
  updateLocation:   (id, b)  => adminRequests.put(`/inventory/locations/${id}`, b).then(unwrap),
  deleteLocation:   (id)     => adminRequests.delete(`/inventory/locations/${id}`).then(unwrap),

  // Categories
  listCategories:   (p = {}, o = {}) => adminRequests.get("/inventory/categories", { params: p, signal: o.signal }).then(unwrap),
  createCategory:   (b)      => adminRequests.post("/inventory/categories", b).then(unwrap),
  updateCategory:   (id, b)  => adminRequests.put(`/inventory/categories/${id}`, b).then(unwrap),
  deleteCategory:   (id)     => adminRequests.delete(`/inventory/categories/${id}`).then(unwrap),

  // Products
  listProducts:     (p = {}, o = {}) => adminRequests.get("/inventory/products", { params: p, signal: o.signal }).then(unwrap),
  getProduct:       (id, p = {}) => adminRequests.get(`/inventory/products/${id}`, { params: p }).then(unwrap),
  lookupProduct:    (q, p = {}) => adminRequests.get("/inventory/products/lookup", { params: { q, ...p } }).then(unwrap),
  createProduct:    (b)      => adminRequests.post("/inventory/products", b).then(unwrap),
  updateProduct:    (id, b)  => adminRequests.put(`/inventory/products/${id}`, b).then(unwrap),
  deleteProduct:    (id)     => adminRequests.delete(`/inventory/products/${id}`).then(unwrap),
  bulkImportProducts: (rows) => adminRequests.post("/inventory/products/bulk-import", { rows }).then((r) => r?.data),

  // Suppliers
  listSuppliers:    (p = {}, o = {}) => adminRequests.get("/inventory/suppliers", { params: p, signal: o.signal }).then(unwrap),
  getSupplier:      (id)     => adminRequests.get(`/inventory/suppliers/${id}`).then(unwrap),
  getSupplierStatement: (id, p = {}) => adminRequests.get(`/inventory/suppliers/${id}/statement`, { params: p }).then(unwrap),
  // { data, summary: { owed, accountCode, openOrders, lastOrder } } for the supplier page
  getSupplierWithSummary: (id) => adminRequests.get(`/inventory/suppliers/${id}`).then((r) => r?.data),
  createSupplier:   (b)      => adminRequests.post("/inventory/suppliers", b).then(unwrap),
  updateSupplier:   (id, b)  => adminRequests.put(`/inventory/suppliers/${id}`, b).then(unwrap),
  deleteSupplier:   (id)     => adminRequests.delete(`/inventory/suppliers/${id}`).then(unwrap),

  // Stock movements
  listMovements:    (p = {}, o = {}) => adminRequests.get("/inventory/stock-movements", { params: p, signal: o.signal }).then(unwrap),
  getBalance:       (p)      => adminRequests.get("/inventory/stock-movements/balance", { params: p }).then(unwrap),
  // the whole body: rows in data, plus booksValue / booksDifference (stock vs the Inventory account)
  getValuation:     (p = {}, o = {}) => adminRequests.get("/inventory/stock-movements/valuation", { params: p, signal: o.signal }).then((r) => r?.data),
  getLowStock:      (p = {}, o = {}) => adminRequests.get("/inventory/stock-movements/low-stock", { params: p, signal: o.signal }).then(unwrap),
  createManualEntry:(b)      => adminRequests.post("/inventory/stock-movements", b).then(unwrap),
  listBatches:      (p = {}, o = {}) => adminRequests.get("/inventory/stock-movements/batches", { params: p, signal: o.signal }).then(unwrap),
  // Serial numbers / IMEIs (serial-tracked products)
  serialHistory:    (serial, p = {}) => adminRequests.get("/inventory/stock-movements/serials/history", { params: { serial, ...p } }).then(unwrap),
  serialsInStock:   (p, o = {}) => adminRequests.get("/inventory/stock-movements/serials/in-stock", { params: p, signal: o.signal }).then((r) => (o.full ? r.data : unwrap(r))), // { product, location } → ["SN", …] (full: { data, seconds })
  checkSerials:     (b, o = {}) => adminRequests.post("/inventory/stock-movements/serials/check", b, { signal: o.signal }).then(unwrap), // units about to come in → { results }
  setSecondImei:    (b)      => adminRequests.patch("/inventory/stock-movements/serials/second", b).then(unwrap),  // { product, serial, serial2 }

  // Stock transfers
  listTransfers:    (p = {}, o = {}) => adminRequests.get("/inventory/transfers", { params: p, signal: o.signal }).then(unwrap),
  getTransfer:      (id)     => adminRequests.get(`/inventory/transfers/${id}`).then(unwrap),
  createTransfer:   (b)      => adminRequests.post("/inventory/transfers", b).then(unwrap),
  updateTransfer:   (id, b)  => adminRequests.put(`/inventory/transfers/${id}`, b).then(unwrap),
  dispatchTransfer: (id)     => adminRequests.post(`/inventory/transfers/${id}/dispatch`).then(unwrap),
  receiveTransfer:  (id, b)  => adminRequests.post(`/inventory/transfers/${id}/receive`, b).then(unwrap),
  cancelTransfer:   (id)     => adminRequests.post(`/inventory/transfers/${id}/cancel`).then(unwrap),

  // Purchase orders
  listPurchaseOrders:  (p = {}, o = {}) => adminRequests.get("/inventory/purchase-orders", { params: p, signal: o.signal }).then(unwrap),
  getPurchaseOrder:    (id)     => adminRequests.get(`/inventory/purchase-orders/${id}`).then(unwrap),
  createPurchaseOrder: (b)      => adminRequests.post("/inventory/purchase-orders", b).then(unwrap),
  updatePurchaseOrder: (id, b)  => adminRequests.put(`/inventory/purchase-orders/${id}`, b).then(unwrap),
  receiveGoods:        (id, b)  => adminRequests.post(`/inventory/purchase-orders/${id}/receive-goods`, b).then(unwrap),
  cancelPurchaseOrder: (id)     => adminRequests.post(`/inventory/purchase-orders/${id}/cancel`).then(unwrap),
  cancelReceipt:        (poId, receiptId, b) => adminRequests.post(`/inventory/purchase-orders/${poId}/receipts/${receiptId}/cancel`, b).then(unwrap),
  cancelAllReceiving:   (poId)              => adminRequests.post(`/inventory/purchase-orders/${poId}/cancel-all-receiving`).then(unwrap),
  // extra costs (transport, clearing, duty) on a delivery: a bill that came later, or remove one. Both return the PO.
  addExtraCosts:        (poId, receiptId, extraCosts) => adminRequests.post(`/inventory/purchase-orders/${poId}/receipts/${receiptId}/extra-costs`, { extraCosts }).then(unwrap),
  removeExtraCost:      (poId, receiptId, costId)     => adminRequests.post(`/inventory/purchase-orders/${poId}/receipts/${receiptId}/extra-costs/${costId}/remove`).then(unwrap),
  repairReceiptGL:      ()                  => adminRequests.post("/inventory/purchase-orders/repair-gl").then((r) => r?.data),

  backfillSupplierApAccounts: () => adminRequests.post("/inventory/suppliers/backfill-ap-accounts").then(unwrap),

  // Supplier payments
  listSupplierPayments:  (p = {}, o = {}) => adminRequests.get("/inventory/supplier-payments", { params: p, signal: o.signal }).then(unwrap),
  createSupplierPayment: (b)      => adminRequests.post("/inventory/supplier-payments", b).then(unwrap),
  voidSupplierPayment:   (id)     => adminRequests.post(`/inventory/supplier-payments/${id}/void`).then(unwrap),

  // Posting asset accounts for cashbook picker (inventory-scoped, no GL_ACCESS_MODULES needed)
  listCashbookAccounts: () => adminRequests.get("/inventory/supplier-payments/cashbook-accounts").then((r) => r?.data ?? []),

  // Credit customers (till sales on credit) and the payments they bring in later
  getCreditCustomer:    (key)    => adminRequests.get("/inventory/credit-customers/customer", { params: { key } }).then(unwrap),
  getCreditStatement:   (key)    => adminRequests.get("/inventory/credit-customers/statement", { params: { key } }).then(unwrap),
  createCreditPayment:  (b)      => adminRequests.post("/inventory/credit-customers/payments", b).then(unwrap),
  voidCreditPayment:    (id, reason) => adminRequests.post(`/inventory/credit-customers/payments/${id}/void`, { reason }).then(unwrap),
  listCreditCashbooks:  () => adminRequests.get("/inventory/credit-customers/cashbook-accounts").then((r) => r?.data ?? []),
  lookupCreditCustomers: (q, o = {}) => adminRequests.get("/inventory/credit-customers/lookup", { params: { q }, signal: o.signal }).then(unwrap),
  setCreditLimit:       (key, creditLimit) => adminRequests.put("/inventory/credit-customers/limit", { key, creditLimit }).then(unwrap),

  // Till cash differences, and shortages charged to staff
  writeOffShortage:     (sessionId, note) => adminRequests.post(`/inventory/till-shortages/${sessionId}/write-off`, { note }).then(unwrap),
  chargeShortage:       (sessionId, b) => adminRequests.post(`/inventory/till-shortages/${sessionId}/charge`, b).then(unwrap),
  shortageStaff:        () => adminRequests.get("/inventory/till-shortages/staff").then(unwrap),
  shortageCashbooks:    () => adminRequests.get("/inventory/till-shortages/cashbook-accounts").then((r) => r?.data ?? []),
  getShortageCharge:    (id) => adminRequests.get(`/inventory/till-shortages/charges/${id}`).then(unwrap),
  updateShortageCharge: (id, b) => adminRequests.patch(`/inventory/till-shortages/charges/${id}`, b).then(unwrap),
  repayShortage:        (id, b) => adminRequests.post(`/inventory/till-shortages/charges/${id}/repay`, b).then(unwrap),
  cancelShortageCharge: (id, reason) => adminRequests.post(`/inventory/till-shortages/charges/${id}/cancel`, { reason }).then(unwrap),
  voidShortageRepayment: (id, reason) => adminRequests.post(`/inventory/till-shortages/repayments/${id}/void`, { reason }).then(unwrap),

  // Tills
  listTills:        (p = {}, o = {}) => adminRequests.get("/inventory/tills", { params: p, signal: o.signal }).then(unwrap),
  getTill:          (id)     => adminRequests.get(`/inventory/tills/${id}`).then(unwrap),
  createTill:       (b)      => adminRequests.post("/inventory/tills", b).then(unwrap),
  updateTill:       (id, b)  => adminRequests.put(`/inventory/tills/${id}`, b).then(unwrap),
  deleteTill:       (id)     => adminRequests.delete(`/inventory/tills/${id}`).then(unwrap),

  // POS Sessions
  listSessions:     (p = {}, o = {}) => adminRequests.get("/pos/sessions", { params: p, signal: o.signal }).then(unwrap),
  getSession:       (id)     => adminRequests.get(`/pos/sessions/${id}`).then(unwrap),
  getActiveSession: (p)      => adminRequests.get("/pos/sessions/active", { params: p }).then(unwrap),
  openSession:      (b)      => adminRequests.post("/pos/sessions", b).then(unwrap),
  closeSession:     (id, b)  => adminRequests.post(`/pos/sessions/${id}/close`, b).then(unwrap),
  cashIn:           (id, b)  => adminRequests.post(`/pos/sessions/${id}/cash-in`, b).then(unwrap),
  cashOut:          (id, b)  => adminRequests.post(`/pos/sessions/${id}/cash-out`, b).then(unwrap),
  getXRead:         (id)     => adminRequests.get(`/pos/sessions/${id}/x-read`).then(unwrap),
  listTillMovements:(p = {}) => adminRequests.get("/pos/till-movements", { params: p }).then(unwrap),

  // POS Sales
  listSales:        (p = {}, o = {}) => adminRequests.get("/pos/sales", { params: p, signal: o.signal }).then(unwrap),
  getSale:          (id)     => adminRequests.get(`/pos/sales/${id}`).then(unwrap),
  smsReceipt:       (id, b = {}) => adminRequests.post(`/pos/sales/${id}/sms`, b).then(unwrap),
  listTillAccounts: (type) => adminRequests.get("/pos/sessions/movement-accounts", { params: { type } }).then(unwrap),
  createSale:       (b)      => adminRequests.post("/pos/sales", b).then(unwrap),
  // till: the units of a serial product on the shelf here ({ product, location } → ["SN", …]),
  // or a scanned serial / IMEI ({ serial, location } → { serial, product }); cashier-permitted
  posSerials:       (p, o = {}) => adminRequests.get("/pos/sales/serials", {
    params: p, signal: o.signal, headers: o.cashierToken ? { "x-pos-cashier": o.cashierToken } : undefined,
  }).then((r) => (o.full ? r.data : unwrap(r))),
  voidSale:         (id, b)  => adminRequests.post(`/pos/sales/${id}/void`, b).then(unwrap),
  getSaleEtims:     (id)     => adminRequests.get(`/pos/sales/${id}/etims`).then(unwrap),          // KRA eTIMS details + QR (SVG) for the receipt
  resendSaleEtims:  (id)     => adminRequests.post(`/pos/sales/${id}/etims/resend`).then((r) => r.data),
  getSalesSummary:  (p = {}) => adminRequests.get("/pos/sales/summary", { params: p }).then(unwrap),
  createReturn:     (b)      => adminRequests.post("/pos/returns", b).then(unwrap),
  // M-Pesa prompt (STK push) from the till; cashier-permitted (PIN token in the body / header)
  sendMpesaPrompt:  (b)      => adminRequests.post("/pos/mpesa", b).then(unwrap),
  getMpesaPrompt:   (id, o = {}) => adminRequests.get(`/pos/mpesa/${id}`, { headers: o.cashierToken ? { "x-pos-cashier": o.cashierToken } : undefined }).then(unwrap),
  listUnclaimedMpesa: (p = {}, o = {}) => adminRequests.get("/pos/mpesa/unclaimed", { params: p, signal: o.signal, headers: o.cashierToken ? { "x-pos-cashier": o.cashierToken } : undefined }).then(unwrap),
  listReturns:      (p = {}, o = {}) => adminRequests.get("/pos/returns", { params: p, signal: o.signal }).then(unwrap),

  // Tax Groups
  listTaxGroups:    (p = {}, o = {}) => adminRequests.get("/inventory/tax-groups", { params: p, signal: o.signal }).then(unwrap),
  createTaxGroup:   (b)      => adminRequests.post("/inventory/tax-groups", b).then(unwrap),
  updateTaxGroup:   (id, b)  => adminRequests.put(`/inventory/tax-groups/${id}`, b).then(unwrap),
  deleteTaxGroup:   (id)     => adminRequests.delete(`/inventory/tax-groups/${id}`).then(unwrap),

  // Units of Measure
  listUnits:        (p = {}, o = {}) => adminRequests.get("/inventory/units", { params: p, signal: o.signal }).then(unwrap),
  createUnit:       (b)      => adminRequests.post("/inventory/units", b).then(unwrap),
  updateUnit:       (id, b)  => adminRequests.put(`/inventory/units/${id}`, b).then(unwrap),
  deleteUnit:       (id)     => adminRequests.delete(`/inventory/units/${id}`).then(unwrap),

  // Extra cost types (landed costs on Receive goods)
  listCostTypes:    (p = {}, o = {}) => adminRequests.get("/inventory/cost-types", { params: p, signal: o.signal }).then(unwrap),
  createCostType:   (b)      => adminRequests.post("/inventory/cost-types", b).then(unwrap),
  updateCostType:   (id, b)  => adminRequests.put(`/inventory/cost-types/${id}`, b).then(unwrap),
  deleteCostType:   (id)     => adminRequests.delete(`/inventory/cost-types/${id}`).then(unwrap),

  // Payment Methods
  listPaymentMethods:    (p = {}, o = {}) => adminRequests.get("/inventory/payment-methods", { params: p, signal: o.signal }).then(unwrap),
  listTakingsAccounts:   ()       => adminRequests.get("/inventory/payment-methods/accounts").then(unwrap),
  createPaymentMethod:   (b)      => adminRequests.post("/inventory/payment-methods", b).then(unwrap),
  updatePaymentMethod:   (id, b)  => adminRequests.put(`/inventory/payment-methods/${id}`, b).then(unwrap),
  deletePaymentMethod:   (id)     => adminRequests.delete(`/inventory/payment-methods/${id}`).then(unwrap),

  // Dashboard (one request: day takings, profit, trend, counts)
  getDashboard: (p = {}, o = {}) => adminRequests.get("/inventory/dashboard", { params: p, signal: o.signal }).then(unwrap),

  // POS / Receipt Settings
  getPOSSettings:    ()  => adminRequests.get("/inventory/pos-settings").then(unwrap),
  updatePOSSettings: (b) => adminRequests.put("/inventory/pos-settings", b).then(unwrap),
  // The company's KRA eTIMS device (same record as Contract Management's). Raw responses, for EtimsSettingsForm.
  etimsSettings: {
    get: () => adminRequests.get("/inventory/pos-settings/etims"),
    update: (b) => adminRequests.put("/inventory/pos-settings/etims", b),
    test: () => adminRequests.post("/inventory/pos-settings/etims/test-connection"),
  },

  // Stock takes (full physical count)
  getStockTake:        (id)     => adminRequests.get(`/inventory/stock-takes/${id}`).then(unwrap),
  createStockTake:     (b)      => adminRequests.post("/inventory/stock-takes", b).then(unwrap),
  saveStockTakeCounts: (id, b)  => adminRequests.patch(`/inventory/stock-takes/${id}/counts`, b).then(unwrap),
  postStockTake:       (id, b)  => adminRequests.post(`/inventory/stock-takes/${id}/post`, b).then(unwrap),
  cancelStockTake:     (id)     => adminRequests.post(`/inventory/stock-takes/${id}/cancel`).then(unwrap),
};

// Paged list replies for the list pages: the whole body { data, total, pages, summary } — the
// helpers above unwrap to the bare array, which loses the totals the pager needs.
const pageOf = (path) => (p = {}, o = {}) =>
  adminRequests.get(path, { params: p, signal: o.signal }).then((r) => r?.data ?? {});
export const inventoryPages = {
  products:        pageOf("/inventory/products"),
  suppliers:       pageOf("/inventory/suppliers"),
  movements:       pageOf("/inventory/stock-movements"),
  expiring:        pageOf("/inventory/stock-movements/expiring"),
  transfers:       pageOf("/inventory/transfers"),
  purchaseOrders:  pageOf("/inventory/purchase-orders"),
  supplierPayments: pageOf("/inventory/supplier-payments"),
  creditCustomers: pageOf("/inventory/credit-customers"),
  creditPayments:  pageOf("/inventory/credit-customers/payments"),
  cashDifferences: pageOf("/inventory/till-shortages"),
  cashDiffByCashier: pageOf("/inventory/till-shortages/by-cashier"),
  shortageCharges: pageOf("/inventory/till-shortages/charges"),
  sales:           pageOf("/pos/sales"),
  returns:         pageOf("/pos/returns"),
  sessions:        pageOf("/pos/sessions"),
  stockTakes:      pageOf("/inventory/stock-takes"),
  serials:         pageOf("/inventory/stock-movements/serials"),
};
/** usePagedList fetchPage result from a paged body. */
export const toPage = (body) => ({
  data: Array.isArray(body?.data) ? body.data : [],
  total: body?.total,
  pages: body?.pages,
  meta: body?.summary ?? null,
});

export { formatMoney } from "../utils/money.js";
export { todayISO } from "../utils/dates.js";

export const normalizeList = (raw, key) => {
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw[key])) return raw[key];
  if (raw && Array.isArray(raw.data)) return raw.data;
  return [];
};

// Till PINs + manager PIN approvals (/api/pos/pins). verifyPin({ pin, purpose: "cashier" | "approve", action?, userId? })
// returns { token, userId, name, purpose, action, expiresIn }. Wrong PIN = 400, locked = 429 (never 401).
export const posPinsApi = {
  listPins:   ()             => adminRequests.get("/pos/pins").then(unwrap),
  getMyPin:   ()             => adminRequests.get("/pos/pins/me").then(unwrap),
  setMyPin:   (pin, password) => adminRequests.put("/pos/pins/me", { pin, password }).then((r) => r?.data),
  removeMyPin: ()            => adminRequests.delete("/pos/pins/me").then((r) => r?.data),
  setUserPin: (userId, pin)  => adminRequests.put(`/pos/pins/${userId}`, { pin }).then((r) => r?.data),
  removeUserPin: (userId)    => adminRequests.delete(`/pos/pins/${userId}`).then((r) => r?.data),
  setUserBranches: (userId, locations) => adminRequests.put(`/pos/pins/${userId}/branches`, { locations }).then((r) => r?.data),
  verifyPin:  (b)            => adminRequests.post("/pos/pins/verify", b).then(unwrap),
};

/** Server said this action needs a manager PIN: returns the approval action ("override" | "void" | "refund" | "cashout") or null. */
export const approvalNeeded = (err) =>
  (err?.response?.status === 403 && err?.response?.data?.code === "APPROVAL_REQUIRED" && err.response.data.approvalAction) || null;
/** Server said the cashier PIN session is over: lock the till. */
export const cashierPinExpired = (err) => err?.response?.data?.code === "CASHIER_PIN_EXPIRED";
/** Closing a shift: "CASH_COUNT_OFF" (count again) | "CASH_DIFF_REASON" (say why) | null. */
export const closeCountProblem = (err) => {
  const code = err?.response?.data?.code;
  return code === "CASH_COUNT_OFF" || code === "CASH_DIFF_REASON" ? code : null;
};
