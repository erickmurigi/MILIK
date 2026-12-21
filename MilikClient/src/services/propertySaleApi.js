import { adminRequests } from "../utils/requestMethods";

const unwrap = (response) => response?.data?.data ?? response?.data;
const unwrapPage = (response) => {
  const d = response?.data;
  return d && typeof d.total === "number" ? d : { data: Array.isArray(d) ? d : [], total: Array.isArray(d) ? d.length : 0, page: 1, pages: 1 };
};

// Report filter: the project picker's comma-separated id list as the reports' ?projectId= param
export const projectParam = (value) => (value ? { projectId: value } : {});

export const saleApi = {
  // Listings
  listListings: async (params = {}) => unwrapPage(await adminRequests.get("/sale/listings", { params })),
  getListing: async (id, params = {}) => unwrap(await adminRequests.get(`/sale/listings/${id}`, { params })),
  // -> { data: [{ at, by, what, from, to, reason, bulk }] } newest first
  getListingPriceHistory: async (id) => (await adminRequests.get(`/sale/listings/${id}/price-history`))?.data,
  createListing: async (payload) => unwrap(await adminRequests.post("/sale/listings", payload)),
  updateListing: async (id, payload) => unwrap(await adminRequests.put(`/sale/listings/${id}`, payload)),
  updateListingStatus: async (id, status) => unwrap(await adminRequests.patch(`/sale/listings/${id}/status`, { status })),
  // payload: { approvedPrice, reason } — approvedPrice === askingPrice clears a prior discount
  approveListingPrice: async (id, payload) => unwrap(await adminRequests.patch(`/sale/listings/${id}/approve-price`, payload)),
  deleteListing: async (id) => unwrap(await adminRequests.delete(`/sale/listings/${id}`)),
  bulkImportListings: async (rows) => (await adminRequests.post("/sale/listings/bulk", rows))?.data,
  uploadListingImages: async (id, formData) => (await adminRequests.post(`/sale/listings/${id}/images`, formData))?.data,
  deleteListingImage: async (id, url) => (await adminRequests.delete(`/sale/listings/${id}/images`, { data: { url } }))?.data,

  // Projects: a project groups units, and each unit is a listing that belongs to it
  listProjects: async (params = {}) => unwrapPage(await adminRequests.get("/sale/projects", { params })),
  getProject: async (id) => unwrap(await adminRequests.get(`/sale/projects/${id}`)),
  createProject: async (payload) => unwrap(await adminRequests.post("/sale/projects", payload)),
  bulkImportProjects: async (rows) => (await adminRequests.post("/sale/projects/bulk", rows))?.data,
  updateProject: async (id, payload) => unwrap(await adminRequests.put(`/sale/projects/${id}`, payload)),
  archiveProject: async (id, archived) => unwrap(await adminRequests.patch(`/sale/projects/${id}/archive`, { archived })),
  deleteProject: async (id) => (await adminRequests.delete(`/sale/projects/${id}`))?.data,
  // PMS Properties, for the project form's "PMS Property" picker (pmsHandoffEnabled) — a plain
  // read of the PMS /properties endpoint, not a Property Sales resource of its own.
  listPmsProperties: async (params = {}) => unwrap(await adminRequests.get("/properties", { params })),
  // -> { data: [units], total, truncated }
  listProjectUnits: async (id, params = {}) => (await adminRequests.get(`/sale/projects/${id}/units`, { params }))?.data,
  // payload: { prefix, from, to, pad, block, floor, floorPlan?: [{floor, count}], propertyType, size, sizeUnit, netArea, balconyArea, askingPrice, titleDeedAvailable, negotiable, assignedAgent, description } -> { created, skipped, requested }
  // floorPlan (optional) replaces the single `floor` value and `to`: each row's `count` units, in range order, get that row's floor.
  generateProjectUnits: async (id, payload) => (await adminRequests.post(`/sale/projects/${id}/units/generate`, payload))?.data,
  // items: [{ listingId, unitNumber, block }] -> { assigned, failed: [{ listingId, error }] }
  assignProjectUnits: async (id, items) => (await adminRequests.post(`/sale/projects/${id}/units/assign`, { items }))?.data,
  // payload: { mode: "percent" | "amount" | "set", value, block? } (available units only) -> { updated }
  updateProjectUnitPrices: async (id, payload) => (await adminRequests.patch(`/sale/projects/${id}/units/price`, payload))?.data,
  applyProjectDetails: async (id) => (await adminRequests.post(`/sale/projects/${id}/units/apply-details`))?.data,
  uploadProjectImages: async (id, formData) => (await adminRequests.post(`/sale/projects/${id}/images`, formData))?.data,
  deleteProjectImage: async (id, url) => (await adminRequests.delete(`/sale/projects/${id}/images`, { data: { url } }))?.data,
  detachProjectUnit: async (id, listingId) => (await adminRequests.delete(`/sale/projects/${id}/units/${listingId}`))?.data,

  // Buyers
  listBuyers: async (params = {}) => unwrapPage(await adminRequests.get("/sale/buyers", { params })),
  getBuyer: async (id, params = {}) => unwrap(await adminRequests.get(`/sale/buyers/${id}`, { params })),
  // -> { data: [{ at, by, from, to, reason, stage: "lead"|"customer", how }] } newest first
  getBuyerAgentHistory: async (id) => (await adminRequests.get(`/sale/buyers/${id}/agent-history`))?.data,
  createBuyer: async (payload) => unwrap(await adminRequests.post("/sale/buyers", payload)),
  updateBuyer: async (id, payload) => unwrap(await adminRequests.put(`/sale/buyers/${id}`, payload)),
  deleteBuyer: async (id) => unwrap(await adminRequests.delete(`/sale/buyers/${id}`)),
  // Managers: give the selected customers to one sales agent ({ ids, assignedAgent, reason })
  assignBuyers: async (payload) => (await adminRequests.post("/sale/buyers/assign", payload))?.data,
  bulkImportBuyers: async (rows) => (await adminRequests.post("/sale/buyers/bulk", rows))?.data,
  sendBuyerSms:   async (id, payload) => unwrap(await adminRequests.post(`/sale/buyers/${id}/sms`,   payload)),
  sendBuyerEmail: async (id, payload) => unwrap(await adminRequests.post(`/sale/buyers/${id}/email`, payload)),
  uploadBuyerDocuments: async (id, formData) => (await adminRequests.post(`/sale/buyers/${id}/documents`, formData))?.data,
  deleteBuyerDocument:  async (id, url) => (await adminRequests.delete(`/sale/buyers/${id}/documents`, { data: { url } }))?.data,

  // Agents
  listAgents: async (params = {}) => unwrapPage(await adminRequests.get("/sale/agents", { params })),
  getAgent: async (id, params = {}) => unwrap(await adminRequests.get(`/sale/agents/${id}`, { params })),
  // { agent, ownRecordsOnly } for the logged-in user — display only; the server enforces the scope
  getMyAgentScope: async () => (await adminRequests.get("/sale/agents/me"))?.data,
  createAgent: async (payload) => unwrap(await adminRequests.post("/sale/agents", payload)),
  bulkImportAgents: async (rows) => (await adminRequests.post("/sale/agents/bulk", rows))?.data,
  updateAgent: async (id, payload) => unwrap(await adminRequests.put(`/sale/agents/${id}`, payload)),
  deleteAgent: async (id) => unwrap(await adminRequests.delete(`/sale/agents/${id}`)),
  // Managers: move all of an agent's leads and customers to another agent ({ toAgent, reason })
  transferAgentBook: async (id, payload) => (await adminRequests.post(`/sale/agents/${id}/transfer`, payload))?.data,

  // Owners
  listOwners: async (params = {}) => unwrapPage(await adminRequests.get("/sale/owners", { params })),
  getOwner: async (id, params = {}) => unwrap(await adminRequests.get(`/sale/owners/${id}`, { params })),
  createOwner: async (payload) => unwrap(await adminRequests.post("/sale/owners", payload)),
  bulkImportOwners: async (rows) => (await adminRequests.post("/sale/owners/bulk", rows))?.data,
  updateOwner: async (id, payload) => unwrap(await adminRequests.put(`/sale/owners/${id}`, payload)),
  deleteOwner: async (id) => unwrap(await adminRequests.delete(`/sale/owners/${id}`)),

  // Owner Statements
  listOwnerStatements: async (params = {}) => unwrapPage(await adminRequests.get("/sale/owner-statements", { params })),
  getOwnerStatement: async (id) => unwrap(await adminRequests.get(`/sale/owner-statements/${id}`)),
  createOwnerStatementDraft: async (payload) => unwrap(await adminRequests.post("/sale/owner-statements/draft", payload)),
  approveOwnerStatement: async (id) => unwrap(await adminRequests.post(`/sale/owner-statements/${id}/approve`)),
  reverseOwnerStatementApproval: async (id) => unwrap(await adminRequests.post(`/sale/owner-statements/${id}/reverse`)),
  deleteOwnerStatementDraft: async (id) => (await adminRequests.delete(`/sale/owner-statements/${id}`))?.data,

  // Buyer Statements
  listBuyerStatements: async (params = {}) => unwrapPage(await adminRequests.get("/sale/buyer-statements", { params })),
  getBuyerStatement: async (id) => unwrap(await adminRequests.get(`/sale/buyer-statements/${id}`)),
  createBuyerStatementDraft: async (payload) => unwrap(await adminRequests.post("/sale/buyer-statements/draft", payload)),
  approveBuyerStatement: async (id) => unwrap(await adminRequests.post(`/sale/buyer-statements/${id}/approve`)),
  reverseBuyerStatementApproval: async (id) => unwrap(await adminRequests.post(`/sale/buyer-statements/${id}/reverse`)),
  deleteBuyerStatementDraft: async (id) => (await adminRequests.delete(`/sale/buyer-statements/${id}`))?.data,

  // Owner Payouts
  listOwnerPayouts: async (params = {}) => unwrapPage(await adminRequests.get("/sale/owner-payouts", { params })),
  createOwnerPayout: async (payload) => unwrap(await adminRequests.post("/sale/owner-payouts", payload)),
  getOwnerOutstandingBalance: async (ownerId) => unwrap(await adminRequests.get(`/sale/owner-payouts/balance/${ownerId}`)),
  // Every deal of this owner the current advocate (or, for staff, whoever the backend resolves) holds
  // trust for, each with its own available balance — the breakdown behind the "pay owner directly from
  // trust across several deals in one go" picker.
  getAdvocateOwnerTrustSummary: async (ownerId) => unwrap(await adminRequests.get(`/sale/owner-payouts/trust-summary/${ownerId}`)),

  // Advocates (conveyancing advocates who collect buyer payments into their own trust account)
  listAdvocates: async (params = {}) => unwrapPage(await adminRequests.get("/sale/advocates", { params })),
  getAdvocate: async (id, params = {}) => unwrap(await adminRequests.get(`/sale/advocates/${id}`, { params })),
  createAdvocate: async (payload) => unwrap(await adminRequests.post("/sale/advocates", payload)),
  updateAdvocate: async (id, payload) => unwrap(await adminRequests.put(`/sale/advocates/${id}`, payload)),
  deleteAdvocate: async (id) => unwrap(await adminRequests.delete(`/sale/advocates/${id}`)),
  linkAdvocateUser: async (id, userId) => unwrap(await adminRequests.post(`/sale/advocates/${id}/users`, { userId })),
  unlinkAdvocateUser: async (id, userId) => unwrap(await adminRequests.delete(`/sale/advocates/${id}/users/${userId}`)),

  // Advocate trust balance — read-only, scoped across every deal this advocate has ever collected
  // trust for (owner/broker/agency-commission payouts each draw against it; there's no generic
  // "remit to the company" action any more, only purpose-specific disbursements straight from trust).
  getAdvocateTrustBalance: async (advocateId) => unwrap(await adminRequests.get(`/sale/advocate-remittances/balance/${advocateId}`)),
  getAdvocateTrustPosition: async (advocateId) => unwrap(await adminRequests.get(`/sale/advocate-remittances/position/${advocateId}`)),

  // Recharge Remittances — real cash an advocate sends specifically to recover rechargeable owner
  // expenses (sale_owner_expense PaymentVouchers).
  // Not run through `unwrap` — the backend's { data: [...] } shape has no `total`/pagination for
  // unwrapPage to key off, but IS the { data } object the caller (SaleAdvocateRemittances.jsx) reads
  // `.data` from; `unwrap` would strip it down to the bare array one level too far.
  listOutstandingRecharges: async (params = {}) => (await adminRequests.get("/sale/recharge-remittances/outstanding", { params }))?.data,
  listRechargeRemittances: async (params = {}) => unwrapPage(await adminRequests.get("/sale/recharge-remittances", { params })),
  createRechargeRemittance: async (payload) => unwrap(await adminRequests.post("/sale/recharge-remittances", payload)),
  voidRechargeRemittance: async (id, payload = {}) => unwrap(await adminRequests.patch(`/sale/recharge-remittances/${id}/void`, payload)),

  // Agency Commission Payouts — real cash an advocate sends specifically to settle Pink House's own
  // (agency) commission on deals funded via their trust account; the one event that finally recognizes
  // that income (it's deferred on the books until this happens). Same { data } shape (no pagination) as
  // listOutstandingRecharges above — not run through `unwrap` for the same reason.
  listOutstandingAgencyCommissions: async (params = {}) => (await adminRequests.get("/sale/agency-commission-payouts/outstanding", { params }))?.data,
  listAgencyCommissionPayouts: async (params = {}) => unwrapPage(await adminRequests.get("/sale/agency-commission-payouts", { params })),
  createAgencyCommissionPayout: async (payload) => unwrap(await adminRequests.post("/sale/agency-commission-payouts", payload)),
  voidAgencyCommissionPayout: async (id, payload = {}) => unwrap(await adminRequests.patch(`/sale/agency-commission-payouts/${id}/void`, payload)),

  // Offers
  listOffers: async (params = {}) => unwrapPage(await adminRequests.get("/sale/offers", { params })),
  getOffer: async (id, params = {}) => unwrap(await adminRequests.get(`/sale/offers/${id}`, { params })),
  createOffer: async (payload) => unwrap(await adminRequests.post("/sale/offers", payload)),
  updateOffer: async (id, payload) => unwrap(await adminRequests.put(`/sale/offers/${id}`, payload)),
  updateOfferStatus: async (id, payload) => unwrap(await adminRequests.patch(`/sale/offers/${id}/status`, payload)),
  releaseOfferReservation: async (id, payload) => unwrap(await adminRequests.patch(`/sale/offers/${id}/reservation`, payload)),
  requestOfferCancellation: async (id, payload) => unwrap(await adminRequests.post(`/sale/offers/${id}/cancellation-request`, payload)),
  decideOfferCancellation: async (id, payload) => unwrap(await adminRequests.post(`/sale/offers/${id}/cancellation-decision`, payload)),
  updateOfferReservationDetails: async (id, payload) => unwrap(await adminRequests.patch(`/sale/offers/${id}/reservation-details`, payload)),
  // payload: { reason } — clears the discount-approval gate so the offer can then be accepted
  approveOfferDiscount: async (id, payload) => unwrap(await adminRequests.patch(`/sale/offers/${id}/approve-discount`, payload)),
  deleteOffer: async (id) => unwrap(await adminRequests.delete(`/sale/offers/${id}`)),

  // Deals
  listDeals: async (params = {}) => unwrapPage(await adminRequests.get("/sale/deals", { params })),
  getDeal: async (id, params = {}) => unwrap(await adminRequests.get(`/sale/deals/${id}`, { params })),
  createDeal: async (payload) => unwrap(await adminRequests.post("/sale/deals", payload)),
  // Take-on of sales made before Milik: a check run (nothing saved) over every row, or the import itself
  // in batches of 50 (each row writes several records). -> { successful, failed, totals }
  checkTakeOn: async (rows) => (await adminRequests.post("/sale/deals/take-on", rows, { params: { dryRun: 1 }, timeout: 120000 }))?.data,
  importTakeOn: async (rows) => {
    const out = { successful: [], failed: [], totals: { sales: 0, agreedPrice: 0, paid: 0, balance: 0, newBuyers: 0 } };
    for (let i = 0; i < rows.length; i += 50) {
      const res = (await adminRequests.post("/sale/deals/take-on", rows.slice(i, i + 50), { timeout: 120000 }))?.data || {};
      out.successful.push(...(res.successful || []));
      out.failed.push(...(res.failed || []));
      Object.keys(out.totals).forEach((k) => { out.totals[k] = Math.round((out.totals[k] + Number(res.totals?.[k] || 0)) * 100) / 100; });
    }
    return out;
  },
  createDealFromOffer: async (offerId, payload) => unwrap(await adminRequests.post(`/sale/deals/from-offer/${offerId}`, payload)),
  updateDeal: async (id, payload) => unwrap(await adminRequests.put(`/sale/deals/${id}`, payload)),
  closeDeal: async (id, payload = {}) => unwrap(await adminRequests.patch(`/sale/deals/${id}/close`, payload)),
  retryPmsHandoff: async (id) => unwrap(await adminRequests.post(`/sale/deals/${id}/pms-handoff`)),
  cancelDeal: async (id, payload = {}) => unwrap(await adminRequests.patch(`/sale/deals/${id}/cancel`, payload)),
  updateDealLegalStatus: async (id, payload) => unwrap(await adminRequests.patch(`/sale/deals/${id}/legal-status`, payload)),
  deleteDeal: async (id) => unwrap(await adminRequests.delete(`/sale/deals/${id}`)),
  sendDealSms:   async (id, payload) => unwrap(await adminRequests.post(`/sale/deals/${id}/sms`,   payload)),
  sendDealEmail: async (id, payload) => unwrap(await adminRequests.post(`/sale/deals/${id}/email`, payload)),
  uploadDealDocument: async (id, formData) => unwrap(await adminRequests.post(`/sale/deals/${id}/documents`, formData)),
  deleteDealDocument: async (id, docId) => unwrap(await adminRequests.delete(`/sale/deals/${id}/documents/${docId}`)),
  // Deposit-only deals: the company confirms what the buyer paid the programme -> updated deal (with totals)
  confirmDealDeposit: async (id, payload) => unwrap(await adminRequests.post(`/sale/deals/${id}/deposit-confirmations`, payload)),
  voidDealDepositConfirmation: async (id, confirmationId, payload) => unwrap(await adminRequests.post(`/sale/deals/${id}/deposit-confirmations/${confirmationId}/void`, payload)),

  // Payments
  listPayments: async (params = {}) => unwrapPage(await adminRequests.get("/sale/payments", { params })),
  // Every payment of one deal (the list endpoint caps a page at 200): first page, then the rest in parallel.
  listAllDealPayments: async (dealId) => {
    const get = async (page) => unwrapPage(await adminRequests.get("/sale/payments", { params: { deal: dealId, page, limit: 200 } }));
    const first = await get(1);
    const pages = Math.min(Math.max(Number(first.pages) || 1, 1), 50);
    const rest = pages > 1 ? await Promise.all(Array.from({ length: pages - 1 }, (_, i) => get(i + 2))) : [];
    return [first, ...rest].flatMap((p) => p?.data ?? []);
  },
  getPayment: async (id, params = {}) => unwrap(await adminRequests.get(`/sale/payments/${id}`, { params })),
  createPayment: async (payload) => unwrap(await adminRequests.post("/sale/payments", payload)),
  updatePayment: async (id, payload) => unwrap(await adminRequests.put(`/sale/payments/${id}`, payload)),
  voidPayment: async (id, payload = {}) => unwrap(await adminRequests.patch(`/sale/payments/${id}/void`, payload)),
  confirmPayment: async (id) => unwrap(await adminRequests.patch(`/sale/payments/${id}/confirm`, {})),
  deletePayment: async (id) => unwrap(await adminRequests.delete(`/sale/payments/${id}`)),
  uploadPaymentEvidence: async (id, formData) => unwrap(await adminRequests.post(`/sale/payments/${id}/evidence`, formData)),
  deletePaymentEvidence: async (id, docId) => unwrap(await adminRequests.delete(`/sale/payments/${id}/evidence/${docId}`)),

  // Invoices
  listInvoices: async (params = {}) => unwrapPage(await adminRequests.get("/sale/invoices", { params })),
  listDealInvoices: async (dealId) => unwrapPage(await adminRequests.get("/sale/invoices", { params: { deal: dealId, limit: 200 } })).data,
  getInvoice: async (id) => unwrap(await adminRequests.get(`/sale/invoices/${id}`)),
  createInvoice: async (payload) => unwrap(await adminRequests.post("/sale/invoices", payload)),
  voidInvoice: async (id, reason) => unwrap(await adminRequests.post(`/sale/invoices/${id}/void`, { reason })),

  // Commissions
  listCommissions: async (params = {}) => unwrapPage(await adminRequests.get("/sale/commissions", { params })),
  getCommission: async (id, params = {}) => unwrap(await adminRequests.get(`/sale/commissions/${id}`, { params })),
  updateCommissionStatus: async (id, payload) => unwrap(await adminRequests.patch(`/sale/commissions/${id}/status`, payload)),
  // An agent's rate change auto-resyncs every open commission server-side — this is a manual fallback
  // for retrying one specific commission, not a normal-workflow action (no UI button calls it).
  changeCommissionWht: async (id, payload) => unwrap(await adminRequests.patch(`/sale/commissions/${id}/wht`, payload)),
  recalculateCommission: async (id, params = {}) => unwrap(await adminRequests.patch(`/sale/commissions/${id}/recalculate`, params)),
  // One row per actual disbursement (a commission can have several partial payouts) — not one per commission.
  listCommissionPayouts: async (params = {}) => unwrapPage(await adminRequests.get("/sale/commissions/payouts", { params })),
  // Deal-negotiated release schedule override — only possible before any tier has released.
  // { tiers: [...] } sets a custom schedule; { clear: true } reverts to the company default.
  setCommissionReleaseScheduleOverride: async (id, payload) => unwrap(await adminRequests.patch(`/sale/commissions/${id}/release-schedule`, payload)),

  // Agency (owner) commissions — no manual approve/pay/reverse action exists for these (recognized
  // revenue, not a disbursement). A rate change in Settings auto-resyncs every open one server-side;
  // recalculateOwnerCommission below is a manual fallback for one record, not a normal-workflow action.
  listOwnerCommissions: async (params = {}) => unwrapPage(await adminRequests.get("/sale/owner-commissions", { params })),
  getOwnerCommission: async (id, params = {}) => unwrap(await adminRequests.get(`/sale/owner-commissions/${id}`, { params })),
  recalculateOwnerCommission: async (id, params = {}) => unwrap(await adminRequests.patch(`/sale/owner-commissions/${id}/recalculate`, params)),
  setOwnerCommissionReleaseScheduleOverride: async (id, payload) => unwrap(await adminRequests.patch(`/sale/owner-commissions/${id}/release-schedule`, payload)),
  // Deposit-only: the programme won't pay the rest of an earned commission -> commission
  writeOffOwnerCommission: async (id, payload) => unwrap(await adminRequests.post(`/sale/owner-commissions/${id}/write-off`, payload)),

  // Cashbook accounts (for payment recording)
  listCashbookAccounts: async (params = {}) => {
    const res = await adminRequests.get("/chart-of-accounts", { params: { ...params, type: "asset" } });
    const rows = res?.data?.data ?? res?.data ?? [];
    return rows.filter((a) => {
      if (!a || a.isHeader === true || a.isPosting === false) return false;
      const text = `${a.name || ""} ${a.group || ""} ${a.subGroup || ""}`.toLowerCase();
      return /cash|bank|m-?pesa|mobile money|wallet|petty|till|collection/.test(text);
    });
  },

  // Reports
  getDashboardStats:    async (params = {}) => unwrap(await adminRequests.get("/sale/reports/dashboard",      { params })),
  getSalesOverview:     async (params = {}) => unwrap(await adminRequests.get("/sale/reports/overview",       { params })),
  getSalesReport:       async (params = {}) => unwrap(await adminRequests.get("/sale/reports/sales",           { params })),
  getMonthlyDetail:     async (params = {}) => unwrap(await adminRequests.get("/sale/reports/monthly-detail",  { params })),
  getCashFlowForecast:  async (params = {}) => unwrap(await adminRequests.get("/sale/reports/cash-flow",       { params })),
  getConversionFunnel:  async (params = {}) => unwrap(await adminRequests.get("/sale/reports/funnel",          { params })),
  getReceivables:          async (params = {}) => unwrapPage(await adminRequests.get("/sale/reports/receivables",           { params })),
  getOverdueInstallments:  async (params = {}) => unwrapPage(await adminRequests.get("/sale/reports/overdue-installments", { params })),
  getSalesRegister:        async (params = {}) => unwrapPage(await adminRequests.get("/sale/reports/register",             { params })),
  getAgentsPerformance: async (params = {}) => unwrap(await adminRequests.get("/sale/reports/agents-performance", { params })),
  // Reports Center: fetches a real rendered PDF (Puppeteer, server-side) as a blob for in-browser preview.
  getReportPdf: async (reportId, params = {}) => (await adminRequests.get(`/sale/reports/pdf/${reportId}`, { params, responseType: "blob" }))?.data,

  // Commission receipts (deposit-only deals): agency commission paid later by the payer (programme / developer owner)
  listCommissionReceipts: async (params = {}) => unwrapPage(await adminRequests.get("/sale/commission-receipts", { params })),
  getCommissionReceipt: async (id) => unwrap(await adminRequests.get(`/sale/commission-receipts/${id}`)),
  listOpenOwnerCommissions: async (owner) => (await adminRequests.get("/sale/commission-receipts/open-commissions", { params: { owner } }))?.data ?? [],
  createCommissionReceipt: async (payload) => unwrap(await adminRequests.post("/sale/commission-receipts", payload)),
  allocateCommissionReceipt: async (id, payload) => unwrap(await adminRequests.post(`/sale/commission-receipts/${id}/allocate`, payload)),
  voidCommissionReceipt: async (id, reason) => unwrap(await adminRequests.post(`/sale/commission-receipts/${id}/void`, { reason })),
  // These three return their own { totals, ... } envelopes, so no unwrap
  getCommissionReceivable: async (params = {}) => (await adminRequests.get("/sale/reports/commission-receivable", { params }))?.data,
  getDepositsPending: async (params = {}) => (await adminRequests.get("/sale/reports/deposits-pending", { params }))?.data,
  getCommissionEarnedVsReceived: async (params = {}) => (await adminRequests.get("/sale/reports/commission-earned-vs-received", { params }))?.data,

  // CRM — Leads
  listLeads:           async (params = {}) => unwrapPage(await adminRequests.get("/sale/leads",                   { params })),
  getLead:             async (id, params = {}) => unwrap(await adminRequests.get(`/sale/leads/${id}`,              { params })),
  createLead:          async (payload)    => unwrap(await adminRequests.post("/sale/leads",                       payload)),
  bulkImportLeads:     async (rows)       => (await adminRequests.post("/sale/leads/bulk", rows))?.data,
  updateLead:          async (id, payload) => unwrap(await adminRequests.put(`/sale/leads/${id}`,                 payload)),
  deleteLead:          async (id)         => unwrap(await adminRequests.delete(`/sale/leads/${id}`)),
  convertLead:         async (id, payload) => unwrap(await adminRequests.patch(`/sale/leads/${id}/convert`,       payload)),
  convertLeadToOffer:  async (id, payload) => unwrap(await adminRequests.post(`/sale/leads/${id}/convert-to-offer`, payload)),
  getLeadsPipeline:    async (params = {}) => unwrap(await adminRequests.get("/sale/leads/pipeline",              { params })),
  sendLeadSms:         async (id, payload) => unwrap(await adminRequests.post(`/sale/leads/${id}/sms`,            payload)),
  sendLeadEmail:       async (id, payload) => unwrap(await adminRequests.post(`/sale/leads/${id}/email`,          payload)),

  // Payment Schedule
  listAllSchedule:      async (params = {}) => unwrapPage(await adminRequests.get("/sale/schedule/all", { params })),
  listSchedule:         async (params = {}) => unwrapPage(await adminRequests.get("/sale/schedule", { params })),
  getOverdueSchedule:   async (params = {}) => unwrapPage(await adminRequests.get("/sale/schedule/overdue", { params })),
  getScheduleSummary:   async (params = {}) => unwrap(await adminRequests.get("/sale/schedule/summary", { params })),
  setSchedule:          async (payload)     => unwrap(await adminRequests.post("/sale/schedule", payload)),
  updateScheduleItem:   async (id, payload) => unwrap(await adminRequests.patch(`/sale/schedule/${id}`, payload)),
  linkPaymentToSchedule:async (id, payload) => unwrap(await adminRequests.patch(`/sale/schedule/${id}/link`, payload)),
  unlinkPaymentFromSchedule: async (id, paymentId) => unwrap(await adminRequests.delete(`/sale/schedule/${id}/link/${paymentId}`)),
  deleteScheduleItem:   async (id)          => unwrap(await adminRequests.delete(`/sale/schedule/${id}`)),
  sendReminders:        async (payload)     => unwrap(await adminRequests.post("/sale/schedule/send-reminders", payload)),

  // CRM — Activities
  listActivities:   async (params = {}) => unwrapPage(await adminRequests.get("/sale/activities",         { params })),
  getActivity:      async (id)          => unwrap(await adminRequests.get(`/sale/activities/${id}`)),
  createActivity:   async (payload)     => unwrap(await adminRequests.post("/sale/activities",            payload)),
  updateActivity:   async (id, payload) => unwrap(await adminRequests.put(`/sale/activities/${id}`,      payload)),
  deleteActivity:   async (id)          => unwrap(await adminRequests.delete(`/sale/activities/${id}`)),

  // Settings
  getSettings: async () => (await adminRequests.get("/sale/settings"))?.data?.settings,

  // Communication templates (under settings)
  addCommTemplate:    async (payload) => (await adminRequests.post("/sale/settings/comm-templates", payload))?.data?.settings,
  updateCommTemplate: async (id, payload) => (await adminRequests.put(`/sale/settings/comm-templates/${id}`, payload))?.data?.settings,
  deleteCommTemplate: async (id) => (await adminRequests.delete(`/sale/settings/comm-templates/${id}`))?.data?.settings,
};

export { todayISO } from "../utils/dates.js";
export { formatMoney as fmtKES } from "../utils/money.js";

export const SALE_MONTHS = [
  "January","February","March","April","May","June",
  "July","August","September","October","November","December",
];

export const normalizeList = (payload, key) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.[key])) return payload[key];
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
};
