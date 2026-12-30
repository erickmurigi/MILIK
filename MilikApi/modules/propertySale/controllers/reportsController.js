import mongoose from "mongoose";
import SaleListing        from "../models/SaleListing.js";
import SaleDeal           from "../models/SaleDeal.js";
import SalePayment        from "../models/SalePayment.js";
import SaleCommission     from "../models/SaleCommission.js";
import SaleOffer          from "../models/SaleOffer.js";
import SaleLead, { LEAD_STATUSES } from "../models/SaleLead.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import SaleProject         from "../models/SaleProject.js";
import { resolveActiveBusinessId } from "../services/businessScope.js";
import { ownDealIds } from "../middleware/agentScope.js";
import { advocateProjectFilter, ownAdvocateDealIds, ownListingIds } from "../middleware/advocateScope.js";
import { andInto } from "../services/saleSearch.js";
import { PROJECT_WITH_AGENT, withEffectiveAgent } from "../services/listingAgent.js";
import { saleDateRange } from "../services/saleDateRange.js";

// Filter fragments restricting each report figure to the caller's own records when the company keeps agents to
// their own data (req.saleAgentId), or when the caller is advocate-scoped (req.saleAdvocateId, mandatory,
// ungated); all empty otherwise. Ids are real ObjectIds because aggregate() does not cast. Payments and
// installments follow the scoped deals either way. `listing` stays empty for agents (listings/buyers are
// business-wide for them) but restricts to the advocate's own listings/units, matching listingsController.js.
const userReportScope = async (req, business) => {
  if (req.saleAdvocateId) {
    // ownListingIds resolved once and shared (each helper would otherwise re-derive it)
    const listingIds = await ownListingIds(req, business);
    const dealIds = await ownAdvocateDealIds(req, business, listingIds);
    return {
      deal: await advocateProjectFilter(req, business, "listing", listingIds),
      listing: { _id: { $in: listingIds } },
      offer: { listing: { $in: listingIds } },
      lead: {}, // leads have no advocate concept (no assignedAdvocate field on SaleLead) — left business-wide
      commission: { deal: { $in: dealIds } },
      dealChild: { deal: { $in: dealIds } },
    };
  }
  if (!req.saleAgentId) return { deal: {}, listing: {}, offer: {}, lead: {}, commission: {}, dealChild: {} };
  const agent = new mongoose.Types.ObjectId(String(req.saleAgentId));
  return {
    deal: { agent },
    listing: {},
    offer: { agent },
    lead: { assignedAgent: agent },
    commission: { agent },
    dealChild: { deal: { $in: await ownDealIds(req, business) } },
  };
};

// Both filters must hold: when a fragment already constrains the same field, the two go under $and.
const both = (a, b) => (Object.keys(b).some((k) => k in a) ? { $and: [a, b] } : { ...a, ...b });

// ?projectId=<id>[,<id>…] narrows every figure to those projects' units (several ids = their combined
// totals; one project = one phase for a company that keeps a project per phase). Leads follow the
// project they are interested in. Added on top of the user's own scope, never instead of it.
// A project's units and sales, remembered for 20s: one dashboard load asks twice, and every report
// screen asks again on each filter change. Short enough that a new sale shows up almost at once.
const PROJECT_IDS_TTL_MS = 20_000;
const projectIdsCache = new Map(); // "business|p1,p2" -> { at, promise }
const projectRecordIds = (business, projectIds) => {
  const key = `${business}|${projectIds.map(String).sort().join(",")}`;
  const hit = projectIdsCache.get(key);
  if (hit && Date.now() - hit.at < PROJECT_IDS_TTL_MS) return hit.promise;
  if (projectIdsCache.size > 500) projectIdsCache.clear();
  const bId = new mongoose.Types.ObjectId(String(business));
  const promise = (async () => {
    const listingIds = await SaleListing.distinct("_id", { business: bId, project: { $in: projectIds } });
    const dealIds = listingIds.length ? await SaleDeal.distinct("_id", { business: bId, listing: { $in: listingIds } }) : [];
    return { listingIds, dealIds };
  })();
  projectIdsCache.set(key, { at: Date.now(), promise });
  promise.catch(() => projectIdsCache.delete(key));
  return promise;
};

const reportScope = async (req, business) => {
  const sc = await userReportScope(req, business);
  const raw = String(req.query?.projectId || "").split(",").map((v) => v.trim()).filter(Boolean);
  if (!raw.length) return sc;
  if (raw.some((v) => !mongoose.isValidObjectId(v))) throw Object.assign(new Error("Invalid project."), { status: 400 });
  const projectIds = raw.map((v) => new mongoose.Types.ObjectId(v));
  const { listingIds, dealIds } = await projectRecordIds(business, projectIds);
  return {
    deal: both(sc.deal, { listing: { $in: listingIds } }),
    listing: both(sc.listing, { _id: { $in: listingIds } }),
    offer: both(sc.offer, { listing: { $in: listingIds } }),
    lead: both(sc.lead, { interestedProject: { $in: projectIds } }),
    commission: both(sc.commission, { deal: { $in: dealIds } }),
    dealChild: both(sc.dealChild, { deal: { $in: dealIds } }),
  };
};

export const getDashboardStats = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const sc = await reportScope(req, business);
    const bId = new mongoose.Types.ObjectId(String(business));

    const now = new Date();
    const [listingStats, dealStats, paymentStats, commissionStats, leadStats, overdueLeads, recentDeals, recentListings] = await Promise.all([
      SaleListing.aggregate([
        { $match: { business: bId, ...sc.listing } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      SaleDeal.aggregate([
        { $match: { business: bId, ...sc.deal } },
        { $group: { _id: "$status", count: { $sum: 1 }, totalValue: { $sum: "$agreedPrice" } } },
      ]),
      SalePayment.aggregate([
        { $match: { business: bId, ...sc.dealChild, status: "paid" } },
        { $group: { _id: null, totalCollected: { $sum: "$amount" }, count: { $sum: 1 } } },
      ]),
      SaleCommission.aggregate([
        { $match: { business: bId, ...sc.commission } },
        { $group: { _id: "$status", totalAmount: { $sum: "$commissionAmount" } } },
      ]),
      SaleLead.aggregate([
        { $match: { business: bId, ...sc.lead } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      SaleLead.countDocuments({
        business: bId, ...sc.lead,
        status: { $nin: ["converted", "lost"] },
        nextFollowUpDate: { $lt: now },
      }),
      SaleDeal.find({ business, ...sc.deal })
        .select("-documents") // uploaded-document metadata is only needed by the deal detail (getDeal)
        .sort({ createdAt: -1 })
        .limit(5)
        .populate("listing", "title listingNumber propertyType")
        .populate("buyer", "fullName buyerNumber")
        // The Recent Deals table shows each deal's agent — without this it always read "—"
        .populate("agent", "fullName agentNumber")
        .lean(),
      SaleListing.find({ business, status: { $in: ["available", "reserved"] }, ...sc.listing })
        .sort({ createdAt: -1 })
        .limit(5)
        .populate("assignedAgent", "fullName")
        .populate(PROJECT_WITH_AGENT)
        .lean(),
    ]);

    const listingMap    = Object.fromEntries(listingStats.map((s) => [s._id, s.count]));
    const dealMap       = Object.fromEntries(dealStats.map((s) => [s._id, { count: s.count, value: s.totalValue }]));
    const commissionMap = Object.fromEntries(commissionStats.map((s) => [s._id, s.totalAmount]));
    const leadMap       = Object.fromEntries(leadStats.map((s) => [s._id, s.count]));
    const activeLeads   = (leadMap.new || 0) + (leadMap.contacted || 0) + (leadMap.qualified || 0) +
                          (leadMap.site_visited || 0) + (leadMap.proposal_sent || 0) + (leadMap.negotiating || 0);

    res.status(200).json({
      listings: {
        available: listingMap.available || 0,
        reserved: listingMap.reserved || 0,
        underContract: listingMap.under_contract || 0,
        sold: listingMap.sold || 0,
        total: Object.values(listingMap).reduce((a, b) => a + b, 0),
      },
      deals: {
        active: dealMap.active?.count || 0,
        closed: dealMap.closed?.count || 0,
        cancelled: dealMap.cancelled?.count || 0,
        activeValue: dealMap.active?.value || 0,
        closedValue: dealMap.closed?.value || 0,
      },
      payments: {
        totalCollected: paymentStats[0]?.totalCollected || 0,
        count: paymentStats[0]?.count || 0,
      },
      commissions: {
        pending: commissionMap.pending || 0,
        approved: commissionMap.approved || 0,
        paid: commissionMap.paid || 0,
      },
      leads: {
        new:          leadMap.new          || 0,
        contacted:    leadMap.contacted    || 0,
        qualified:    leadMap.qualified    || 0,
        siteVisited:  leadMap.site_visited || 0,
        proposalSent: leadMap.proposal_sent || 0,
        negotiating:  leadMap.negotiating  || 0,
        converted:    leadMap.converted    || 0,
        lost:         leadMap.lost         || 0,
        active:       activeLeads,
        overdue:      overdueLeads,
        total:        Object.values(leadMap).reduce((a, b) => a + b, 0),
      },
      recentDeals,
      recentListings: recentListings.map(withEffectiveAgent),
    });
  } catch (err) {
    next(err);
  }
};

// ── Dashboard overview ───────────────────────────────────────────────────────────────────────
// One request for the Property Sales dashboard: monthly sales / expected / collected for a year, the
// inventory by status with its value, what is owed and overdue, commissions, the top projects and
// agents. Same agent/advocate scoping as every other report figure.
//
// Deposit-only deals (programme pays the price; the company only confirms the deposit): every MONEY
// figure uses the deposit — expected = depositAmount (due in the month the deal is signed), collected
// = non-void deposit confirmations (by confirmation date), owed = deposit not yet confirmed; the deal is
// settled once its deposit is confirmed. Sales value (agreed price) stays the full price.
const PAYMENT_PAID = "paid";
// what the dashboard needs from a deal to work out its money
const DEAL_MONEY_FIELDS = "_id status listing agreedPrice depositAmount collectionMode depositConfirmations";
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const getSalesOverview = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const sc = await reportScope(req, business);
    const bId = new mongoose.Types.ObjectId(String(business));
    const now = new Date();
    const currentYear = now.getFullYear();
    const year = Number(req.query.year) || currentYear;
    const yearStart = new Date(year, 0, 1);
    const yearEnd = new Date(year + 1, 0, 1);
    const boundaries = Array.from({ length: 13 }, (_, i) => new Date(year, i, 1));
    const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const liveDeal = { business: bId, ...sc.deal, status: { $in: ["active", "closed"] } };
    const openInstalment = { status: { $in: ["upcoming", "overdue"] } };

    const bucket = (Model, match, dateField, sumField) => Model.aggregate([
      { $match: match },
      { $bucket: { groupBy: `$${dateField}`, boundaries, default: "out", output: { count: { $sum: 1 }, amount: { $sum: `$${sumField}` } } } },
    ]);

    const [
      salesRows, collectedRows, dueRows, depositDueRows, depositConfirmedRows,
      inventoryRows, dealTotals, paidRows, instalmentTotals,
      offerTotals, commissionRows, unitRows, agentRows, firstDeal, agencyReceivableRows,
      liveDeals, projectDeals, billedRows,
    ] = await Promise.all([
      bucket(SaleDeal, { ...liveDeal, dealDate: { $gte: yearStart, $lt: yearEnd } }, "dealDate", "agreedPrice"),
      bucket(SalePayment, { business: bId, ...sc.dealChild, status: PAYMENT_PAID, isTakeOn: { $ne: true }, paymentDate: { $gte: yearStart, $lt: yearEnd } }, "paymentDate", "amount"),
      bucket(SalePaymentSchedule, { business: bId, ...sc.dealChild, status: { $ne: "waived" }, dueDate: { $gte: yearStart, $lt: yearEnd } }, "dueDate", "expectedAmount"),
      // deposit-only: the deposit is expected in the month the deal is signed…
      bucket(SaleDeal, { ...liveDeal, collectionMode: "deposit_only", dealDate: { $gte: yearStart, $lt: yearEnd } }, "dealDate", "depositAmount"),
      // …and collected as each (non-void) confirmation lands
      SaleDeal.aggregate([
        { $match: { ...liveDeal, collectionMode: "deposit_only", "depositConfirmations.date": { $gte: yearStart, $lt: yearEnd } } },
        { $unwind: "$depositConfirmations" },
        { $match: { "depositConfirmations.voided": { $ne: true }, "depositConfirmations.date": { $gte: yearStart, $lt: yearEnd } } },
        { $bucket: { groupBy: "$depositConfirmations.date", boundaries, default: "out", output: { count: { $sum: 1 }, amount: { $sum: "$depositConfirmations.amount" } } } },
      ]),
      SaleListing.aggregate([
        { $match: { business: bId, ...sc.listing } },
        { $group: { _id: "$status", count: { $sum: 1 }, value: { $sum: "$askingPrice" } } },
      ]),
      SaleDeal.aggregate([
        { $match: liveDeal },
        { $group: { _id: "$status", count: { $sum: 1 }, value: { $sum: "$agreedPrice" } } },
      ]),
      // per deal: what each has paid — ONE pass over payments, grouped by deal (was a sub-query per deal)
      SalePayment.aggregate([
        { $match: { business: bId, status: PAYMENT_PAID } },
        { $group: { _id: "$deal", paid: { $sum: "$amount" } } },
      ]),
      SalePaymentSchedule.aggregate([
        { $match: { business: bId, ...sc.dealChild, ...openInstalment } },
        { $project: { dueDate: 1, left: { $max: [0, { $subtract: ["$expectedAmount", { $ifNull: ["$amountPaid", 0] }] }] } } },
        { $match: { left: { $gt: 0 } } },
        { $group: {
          _id: null,
          overdueCount: { $sum: { $cond: [{ $lt: ["$dueDate", now] }, 1, 0] } },
          overdueAmount: { $sum: { $cond: [{ $lt: ["$dueDate", now] }, "$left", 0] } },
          next30Count: { $sum: { $cond: [{ $and: [{ $gte: ["$dueDate", now] }, { $lt: ["$dueDate", in30] }] }, 1, 0] } },
          next30Amount: { $sum: { $cond: [{ $and: [{ $gte: ["$dueDate", now] }, { $lt: ["$dueDate", in30] }] }, "$left", 0] } },
        } },
      ]),
      SaleOffer.aggregate([
        { $match: { business: bId, ...sc.offer, status: { $in: ["pending", "negotiating"] } } },
        { $group: { _id: null, count: { $sum: 1 }, value: { $sum: "$offerAmount" } } },
      ]),
      // Payable = what is owed to agents now, the same figure as 2180 Commissions Payable: what has
      // accrued (released tiers on a staged commission; the whole amount once a plain one is approved)
      // less what has been paid out. Paid = what actually went out (partial payouts included).
      SaleCommission.aggregate([
        { $match: { business: bId, ...sc.commission, status: { $ne: "cancelled" } } },
        { $project: {
            // a commission marked paid before payouts were tracked has no paidOutAmount: it still owes nothing
            paid: { $cond: [
              { $eq: ["$status", "paid"] },
              { $max: [{ $ifNull: ["$paidOutAmount", 0] }, { $ifNull: ["$commissionAmount", 0] }] },
              { $ifNull: ["$paidOutAmount", 0] },
            ] },
            accrued: { $cond: [
              { $gt: [{ $size: { $ifNull: ["$releaseSchedule", []] } }, 0] },
              { $sum: { $map: { input: { $ifNull: ["$tierReleases", []] }, as: "t", in: { $ifNull: ["$$t.amount", 0] } } } },
              { $cond: [{ $in: ["$status", ["approved", "paid"]] }, { $ifNull: ["$commissionAmount", 0] }, 0] },
            ] },
        } },
        { $group: {
            _id: null,
            payable: { $sum: { $max: [{ $subtract: ["$accrued", "$paid"] }, 0] } },
            paid: { $sum: "$paid" },
        } },
      ]),
      // projects: every unit's project and status, and every live deal on a unit — read once and grouped
      // below (was a scan of every deal and payment per project)
      SaleListing.find({ business: bId, ...sc.listing }).select("_id project status").lean(),
      // agents: sales signed this year
      SaleDeal.aggregate([
        { $match: { ...liveDeal, agent: { $ne: null }, dealDate: { $gte: yearStart, $lt: yearEnd } } },
        { $group: { _id: "$agent", deals: { $sum: 1 }, value: { $sum: "$agreedPrice" } } },
        { $sort: { value: -1 } },
        { $limit: 5 },
        { $lookup: { from: "saleagents", localField: "_id", foreignField: "_id", as: "a" } },
        { $project: { deals: 1, value: 1, name: { $ifNull: [{ $first: "$a.fullName" }, "Agent"] } } },
      ]),
      SaleDeal.findOne({ business: bId, ...sc.deal }).sort({ dealDate: 1 }).select("dealDate").lean(),
      // the agency's own money on deposit-only deals: earned commission the programme hasn't paid yet
      SaleOwnerCommission.aggregate([
        { $match: { business: bId, ...sc.dealChild, collectionMode: "deposit_only", status: "approved", collectionStatus: { $in: ["earned", "partly_paid"] } } },
        { $group: {
          _id: null,
          count: { $sum: 1 },
          amount: { $sum: { $max: [0, { $subtract: [{ $ifNull: ["$receivableAmount", 0] }, { $add: [{ $ifNull: ["$receivedAmount", 0] }, { $ifNull: ["$writtenOffAmount", 0] }] }] }] } },
        } },
      ]),
      // live deals in this user's scope (money totals) and, for the Projects table, every live deal on a
      // unit (the table is scoped by unit, as before) — the same query when the user sees everything
      SaleDeal.find(liveDeal).select(DEAL_MONEY_FIELDS).lean(),
      Object.keys(sc.deal).length ? SaleDeal.find({ business: bId, status: { $in: ["active", "closed"] } }).select(DEAL_MONEY_FIELDS).lean() : null,
      // billed to buyers so far: every instalment that has fallen due (deposit-only deposits are added below)
      SalePaymentSchedule.aggregate([
        { $match: { business: bId, ...sc.dealChild, status: { $ne: "waived" }, dueDate: { $lte: now } } },
        { $group: { _id: null, amount: { $sum: "$expectedAmount" } } },
      ]),
    ]);

    // ── money and projects, from the deals/payments/units read once above ──
    const paidByDealId = new Map(paidRows.map((r) => [String(r._id), Number(r.paid || 0)]));
    const dealMoney = (d) => {
      const depositOnly = d.collectionMode === "deposit_only";
      const expected = depositOnly ? Number(d.depositAmount || 0) : Number(d.agreedPrice || 0);
      const confirmed = depositOnly ? (d.depositConfirmations || []).filter((c) => !c.voided).reduce((t, c) => t + Number(c.amount || 0), 0) : 0;
      const paid = paidByDealId.get(String(d._id)) || 0;
      return { depositOnly, expected, confirmed, paid, collected: depositOnly ? confirmed : paid };
    };
    const pd = { invoiced: Number(billedRows?.[0]?.amount || 0), expected: 0, collected: 0, owed: 0, closedNoPayments: 0, closedNoPaymentsValue: 0, depositsPending: 0, depositsPendingAmount: 0, depositOnlyDeals: 0 };
    for (const d of liveDeals) {
      const m = dealMoney(d);
      const left = m.expected - m.collected;
      pd.expected += m.expected;
      pd.collected += m.collected;
      if (m.depositOnly) pd.invoiced += m.expected; // a deposit is due when the deal is signed
      pd.owed += Math.max(0, left);
      // only full-price deals can be "closed with no payments": a deposit-only deal is paid by confirmation
      if (d.status === "closed" && !m.depositOnly && m.collected <= 0) { pd.closedNoPayments += 1; pd.closedNoPaymentsValue += m.expected; }
      if (m.depositOnly) {
        pd.depositOnlyDeals += 1;
        if (left > 0.005) pd.depositsPending += 1;
        pd.depositsPendingAmount += Math.max(0, left);
      }
    }
    const projectGroups = new Map(); // project id (or "" for none) -> row
    const unitProject = new Map();
    for (const u of unitRows) {
      const key = u.project ? String(u.project) : "";
      unitProject.set(String(u._id), key);
      const g = projectGroups.get(key) || { _id: u.project || null, units: 0, sold: 0, reserved: 0, available: 0, salesValue: 0, expected: 0, collected: 0, depositOnly: false };
      g.units += 1;
      if (u.status === "sold" || u.status === "under_contract") g.sold += 1;
      else if (u.status === "reserved") g.reserved += 1;
      else if (u.status === "available") g.available += 1;
      projectGroups.set(key, g);
    }
    for (const d of projectDeals || liveDeals) {
      const key = unitProject.get(String(d.listing));
      if (key === undefined) continue; // a deal on a unit outside this user's scope
      const g = projectGroups.get(key);
      const m = dealMoney(d);
      g.salesValue += Number(d.agreedPrice || 0);
      g.expected += m.expected;
      g.collected += m.confirmed + m.paid; // as before: confirmations plus any buyer payments
      if (m.depositOnly) g.depositOnly = true;
    }
    const projectIds = [...projectGroups.values()].map((g) => g._id).filter(Boolean);
    const projectNames = new Map((projectIds.length ? await SaleProject.find({ _id: { $in: projectIds } }).select("name").lean() : []).map((p) => [String(p._id), p.name]));
    const projectRows = [...projectGroups.values()]
      .map((g) => ({ ...g, name: g._id ? projectNames.get(String(g._id)) || "Project" : null }))
      .sort((a, b) => (b.salesValue - a.salesValue) || (b.units - a.units))
      .slice(0, 60);

    const months = Array.from({ length: 12 }, () => ({ salesValue: 0, salesCount: 0, collected: 0, due: 0, expected: 0 }));
    const fill = (rows, apply) => rows.forEach((r) => {
      const idx = r._id instanceof Date ? r._id.getMonth() : -1;
      if (idx >= 0 && r._id.getFullYear() === year) apply(months[idx], r);
    });
    fill(salesRows, (m, r) => { m.salesValue = round2(r.amount); m.salesCount = r.count; });
    fill(collectedRows, (m, r) => { m.collected = round2(r.amount); });
    fill(dueRows, (m, r) => { m.due = round2(r.amount); });
    fill(depositConfirmedRows, (m, r) => { m.collected = round2(m.collected + r.amount); });
    fill(depositDueRows, (m, r) => { m.depositsDue = round2(r.amount); });
    // what the company expects to collect that month: instalments due + deposits on deals signed
    months.forEach((m) => { m.expected = round2(m.due + (m.depositsDue || 0)); });

    const inv = Object.fromEntries(inventoryRows.map((r) => [r._id, { count: r.count, value: round2(r.value) }]));
    const deals = Object.fromEntries(dealTotals.map((r) => [r._id, { count: r.count, value: round2(r.value) }]));
    const it = instalmentTotals[0] || {};
    const com = commissionRows[0] || {};
    const firstYear = firstDeal?.dealDate ? Math.min(new Date(firstDeal.dealDate).getFullYear(), currentYear) : currentYear;

    res.status(200).json({
      year, currentYear, firstYear, currentMonth: now.getMonth(),
      months,
      inventory: {
        available: inv.available || { count: 0, value: 0 },
        reserved: inv.reserved || { count: 0, value: 0 },
        underContract: inv.under_contract || { count: 0, value: 0 },
        sold: inv.sold || { count: 0, value: 0 },
        blocked: inv.blocked || { count: 0, value: 0 },
        total: Object.values(inv).reduce((t, v) => t + v.count, 0),
      },
      deals: {
        active: deals.active || { count: 0, value: 0 },
        closed: deals.closed || { count: 0, value: 0 },
      },
      money: {
        contractValue: round2((deals.active?.value || 0) + (deals.closed?.value || 0)),
        expected: round2(pd.expected || 0),
        invoiced: round2(pd.invoiced || 0),
        collected: round2(pd.collected || 0),
        owed: round2(pd.owed || 0),
        depositOnlyDeals: pd.depositOnlyDeals || 0,
        depositsPending: pd.depositsPending || 0,
        depositsPendingAmount: round2(pd.depositsPendingAmount || 0),
        overdueAmount: round2(it.overdueAmount || 0),
        overdueCount: it.overdueCount || 0,
        next30Amount: round2(it.next30Amount || 0),
        next30Count: it.next30Count || 0,
        closedNoPayments: pd.closedNoPayments || 0,
        closedNoPaymentsValue: round2(pd.closedNoPaymentsValue || 0),
      },
      offers: { count: offerTotals[0]?.count || 0, value: round2(offerTotals[0]?.value || 0) },
      commissions: {
        payable: round2(com.payable || 0),
        paid: round2(com.paid || 0),
        agencyReceivable: round2(agencyReceivableRows[0]?.amount || 0),
        agencyReceivableCount: agencyReceivableRows[0]?.count || 0,
      },
      projects: projectRows.filter((p) => p._id).map((p) => ({ _id: p._id, name: p.name, units: p.units, sold: p.sold, reserved: p.reserved, available: p.available, salesValue: round2(p.salesValue), expected: round2(p.expected), collected: round2(p.collected), depositOnly: Boolean(p.depositOnly) })),
      // properties that belong to no project, as one row
      otherProperties: (() => {
        const p = projectRows.find((r) => !r._id);
        return p ? { units: p.units, sold: p.sold, reserved: p.reserved, available: p.available, salesValue: round2(p.salesValue), expected: round2(p.expected), collected: round2(p.collected), depositOnly: Boolean(p.depositOnly) } : null;
      })(),
      agents: agentRows.map((a) => ({ _id: a._id, name: a.name, deals: a.deals, value: round2(a.value) })),
    });
  } catch (err) {
    next(err);
  }
};

const MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];

export const getSalesReport = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const sc = await reportScope(req, business);
    const bId = new mongoose.Types.ObjectId(String(business));
    const year = Number(req.query.year) || new Date().getFullYear();

    const yearStart = new Date(year, 0, 1);
    const yearEnd = new Date(year + 1, 0, 1);

    // 13 local-time month boundaries (same as the previous in-memory passes): month i = [start_i, start_i+1)
    const boundaries = Array.from({ length: 13 }, (_, i) => new Date(year, i, 1));

    // Buckets a date expression into the 12 months server-side; values outside the window fall into "out" (ignored).
    const bucketByMonth = (Model, match, dateExpr, sumField) =>
      Model.aggregate([
        { $match: match },
        {
          $bucket: {
            groupBy: dateExpr,
            boundaries,
            default: "out",
            output: { count: { $sum: 1 }, ...(sumField && { amount: { $sum: `$${sumField}` } }) },
          },
        },
      ]);

    // Deals: same pre-filter as before (a superset of both metrics' windows), then per-status month buckets.
    // Active -> dealDate || createdAt; closed -> actualClosingDate || updatedAt (legacy closed deals).
    const dealMonthly = (status, dateExpr) => [
      { $match: { status } },
      { $bucket: { groupBy: dateExpr, boundaries, default: "out", output: { count: { $sum: 1 } } } },
    ];

    // Built separately (not as a literal `$or:` key inside the match object below) because sc.deal can
    // itself carry a top-level `$or` (advocate scoping) — a second literal `$or:` key in the same object
    // would silently overwrite it via plain JS object-key collision, not a Mongo-level merge.
    const dealWindowOr = {
      $or: [
        { dealDate: { $gte: yearStart, $lt: yearEnd } },
        { createdAt: { $gte: yearStart, $lt: yearEnd } },
        // Deals closed in-window even if created/dated earlier. The second
        // branch covers legacy closed deals without actualClosingDate, which
        // are classified by updatedAt below.
        { actualClosingDate: { $gte: yearStart, $lt: yearEnd } },
        { status: "closed", actualClosingDate: null, updatedAt: { $gte: yearStart, $lt: yearEnd } },
      ],
    };
    const dealWindowMatch = andInto({ business: bId, ...sc.deal }, dealWindowOr);

    const [listingRows, offerRows, dealRows, paymentRows, commissionRows] = await Promise.all([
      bucketByMonth(SaleListing, { business: bId, ...sc.listing, createdAt: { $gte: yearStart, $lt: yearEnd } }, "$createdAt"),
      bucketByMonth(SaleOffer, { business: bId, ...sc.offer, createdAt: { $gte: yearStart, $lt: yearEnd } }, "$createdAt"),
      SaleDeal.aggregate([
        {
          $match: dealWindowMatch,
        },
        {
          $facet: {
            active: dealMonthly("active", { $ifNull: ["$dealDate", "$createdAt"] }),
            closed: dealMonthly("closed", { $ifNull: ["$actualClosingDate", "$updatedAt"] }),
          },
        },
      ]),
      bucketByMonth(SalePayment, { business: bId, ...sc.dealChild, status: "paid", isTakeOn: { $ne: true }, paymentDate: { $gte: yearStart, $lt: yearEnd } }, "$paymentDate", "amount"),
      bucketByMonth(SaleCommission, { business: bId, ...sc.commission, status: { $in: ["approved", "paid"] }, updatedAt: { $gte: yearStart, $lt: yearEnd } }, "$updatedAt", "commissionAmount"),
    ]);

    // Bucket rows are keyed by their lower boundary date -> month index 0-11
    const boundaryTimes = boundaries.map((d) => d.getTime());
    const toMonthMap = (rows) => {
      const out = new Array(12).fill(null);
      for (const r of rows) {
        const idx = r._id instanceof Date ? boundaryTimes.indexOf(r._id.getTime()) : -1;
        if (idx >= 0 && idx < 12) out[idx] = r;
      }
      return out;
    };
    const listingsByMonth    = toMonthMap(listingRows);
    const offersByMonth      = toMonthMap(offerRows);
    const dealsActiveByMonth = toMonthMap(dealRows[0]?.active ?? []);
    const dealsClosedByMonth = toMonthMap(dealRows[0]?.closed ?? []);
    const paymentsByMonth    = toMonthMap(paymentRows);
    const commissionsByMonth = toMonthMap(commissionRows);

    const months = Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      monthName: MONTH_NAMES[i],
      listings: listingsByMonth[i]?.count || 0,
      offers: offersByMonth[i]?.count || 0,
      dealsActive: dealsActiveByMonth[i]?.count || 0,
      dealsClosed: dealsClosedByMonth[i]?.count || 0,
      revenue: paymentsByMonth[i]?.amount || 0,
      commissionsApproved: commissionsByMonth[i]?.amount || 0,
    }));

    const totals = months.reduce(
      (acc, m) => ({
        listings: acc.listings + m.listings,
        offers: acc.offers + m.offers,
        dealsActive: acc.dealsActive + m.dealsActive,
        dealsClosed: acc.dealsClosed + m.dealsClosed,
        revenue: acc.revenue + m.revenue,
        commissionsApproved: acc.commissionsApproved + m.commissionsApproved,
      }),
      { listings: 0, offers: 0, dealsActive: 0, dealsClosed: 0, revenue: 0, commissionsApproved: 0 }
    );

    res.status(200).json({ year, months, totals });
  } catch (err) {
    next(err);
  }
};

// Max installments returned per cash-flow bucket (bucket count/amount always cover the full set)
const CASH_FLOW_ITEM_CAP = 200;

export const getCashFlowForecast = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const sc = await reportScope(req, business);
    const bId      = new mongoose.Types.ObjectId(String(business));
    const now      = new Date();

    const d30  = new Date(now); d30.setDate(d30.getDate() + 30);
    const d60  = new Date(now); d60.setDate(d60.getDate() + 60);
    const d90  = new Date(now); d90.setDate(d90.getDate() + 90);

    const openStatuses = { $in: ["upcoming", "overdue"] };

    // Bucket ranges on dueDate - identical boundaries to the previous JS bucketing:
    // overdue: due < now; next30: now <= due <= d30; next60: d30 < due <= d60; next90: d60 < due <= d90; beyond90: > d90
    const RANGES = {
      overdue:  { $lt: now },
      next30:   { $gte: now, $lte: d30 },
      next60:   { $gt: d30, $lte: d60 },
      next90:   { $gt: d60, $lte: d90 },
      beyond90: { $gt: d90 },
    };
    const keys = Object.keys(RANGES);

    // Count/amount for EVERY open installment come from one aggregate; only the listed items are capped.
    const [totalsRows, ...itemLists] = await Promise.all([
      SalePaymentSchedule.aggregate([
        { $match: { business: bId, ...sc.dealChild, status: openStatuses } },
        {
          $group: {
            _id: {
              $switch: {
                branches: [
                  { case: { $lt: ["$dueDate", now] },  then: "overdue" },
                  { case: { $lte: ["$dueDate", d30] }, then: "next30" },
                  { case: { $lte: ["$dueDate", d60] }, then: "next60" },
                  { case: { $lte: ["$dueDate", d90] }, then: "next90" },
                ],
                default: "beyond90",
              },
            },
            count: { $sum: 1 },
            amount: { $sum: "$expectedAmount" },
          },
        },
      ]),
      ...keys.map((k) =>
        SalePaymentSchedule.find({ business: bId, ...sc.dealChild, status: openStatuses, dueDate: RANGES[k] })
          .select("deal installmentNumber dueDate expectedAmount description status")
          .populate({
            path: "deal",
            select: "dealNumber",
            populate: [
              { path: "listing", select: "title" },
              { path: "buyer",   select: "fullName" },
            ],
          })
          .sort({ dueDate: 1 })
          .limit(CASH_FLOW_ITEM_CAP)
          .lean()
      ),
    ]);

    const totalsMap = Object.fromEntries(totalsRows.map((r) => [r._id, r]));
    const out = {};
    keys.forEach((k, idx) => {
      const items = itemLists[idx];
      const count = totalsMap[k]?.count || 0;
      // count/amount cover every open installment in the bucket; items is capped (hasMore flags truncation)
      out[k] = { count, amount: totalsMap[k]?.amount || 0, items, hasMore: count > items.length };
    });

    res.status(200).json({
      ...out,
      totalPipeline: keys.reduce((sum, k) => sum + out[k].amount, 0),
    });
  } catch (err) {
    next(err);
  }
};

export const getConversionFunnel = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const sc = await reportScope(req, business);
    const bId      = new mongoose.Types.ObjectId(String(business));
    // ?dateFrom/?dateTo: leads by the day they came in, offers by offer date, deals by deal date
    const range = saleDateRange(req.query?.dateFrom, req.query?.dateTo);
    const inRange = (field) => (range ? { [field]: range } : {});

    const [leadStats, offerStats, dealStats] = await Promise.all([
      SaleLead.aggregate([{ $match: { business: bId, ...sc.lead, ...inRange("createdAt") } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
      SaleOffer.aggregate([{ $match: { business: bId, ...sc.offer, ...inRange("offerDate") } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
      SaleDeal.aggregate([{ $match: { business: bId, ...sc.deal, ...inRange("dealDate") } }, { $group: { _id: "$status", count: { $sum: 1 }, value: { $sum: "$agreedPrice" } } }]),
    ]);

    const lm = Object.fromEntries(leadStats.map((s) => [s._id, s.count]));
    const om = Object.fromEntries(offerStats.map((s) => [s._id, s.count]));
    const dm = Object.fromEntries(dealStats.map((s) => [s._id, { count: s.count, value: s.value }]));

    const totalLeads   = Object.values(lm).reduce((a, b) => a + b, 0);
    const totalOffers  = Object.values(om).reduce((a, b) => a + b, 0);
    const totalDeals   = Object.values(dm).reduce((a, b) => a + b.count, 0);
    const closedDeals  = dm.closed?.count  || 0;
    const closedValue  = dm.closed?.value  || 0;
    const activeDeals  = dm.active?.count  || 0;
    const activeValue  = dm.active?.value  || 0;

    res.status(200).json({
      leads: {
        total:       totalLeads,
        new:         lm.new          || 0,
        contacted:   lm.contacted    || 0,
        qualified:   lm.qualified    || 0,
        siteVisited: lm.site_visited || 0,
        proposalSent: lm.proposal_sent || 0,
        // Leads sitting in a custom pipeline stage from Sale Settings (not one of the built-in statuses)
        other:       Object.entries(lm).reduce((sum, [status, count]) => (LEAD_STATUSES.includes(status) ? sum : sum + count), 0),
        negotiating: lm.negotiating  || 0,
        converted:   lm.converted    || 0,
        lost:        lm.lost         || 0,
      },
      offers: {
        total:       totalOffers,
        pending:     om.pending     || 0,
        negotiating: om.negotiating || 0,
        accepted:    om.accepted    || 0,
        rejected:    om.rejected    || 0,
        expired:     om.expired     || 0,
        withdrawn:   om.withdrawn   || 0,
      },
      deals: {
        total: totalDeals, active: activeDeals, closed: closedDeals,
        cancelled: dm.cancelled?.count || 0,
        activeValue, closedValue,
      },
      rates: {
        leadsToOffers: totalLeads  > 0 ? Math.round((totalOffers / totalLeads)  * 100) : 0,
        offersToDeals: totalOffers > 0 ? Math.round((totalDeals  / totalOffers) * 100) : 0,
        dealsToClose:  totalDeals  > 0 ? Math.round((closedDeals / totalDeals)  * 100) : 0,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const getMonthlyDetail = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const sc = await reportScope(req, business);
    const year = Number(req.query.year) || new Date().getFullYear();
    const month = Math.min(12, Math.max(1, Number(req.query.month) || 1));

    const monthStart = new Date(year, month - 1, 1);
    const monthEnd = new Date(year, month, 1);

    // Same object-key-collision hazard as getSalesReport — sc.deal's own $or (advocate scoping) must not
    // sit in the same literal object as another $or key, so it's composed via andInto instead.
    const monthDealMatch = andInto({ business, ...sc.deal }, {
      $or: [
        { dealDate: { $gte: monthStart, $lt: monthEnd } },
        { createdAt: { $gte: monthStart, $lt: monthEnd } },
        // Deals closed in this month even if created/dated earlier (legacy
        // closed deals without actualClosingDate fall back to updatedAt)
        { actualClosingDate: { $gte: monthStart, $lt: monthEnd } },
        { status: "closed", actualClosingDate: null, updatedAt: { $gte: monthStart, $lt: monthEnd } },
      ],
    });

    const [listings, offers, deals, payments, commissions] = await Promise.all([
      SaleListing.find({ business, ...sc.listing, createdAt: { $gte: monthStart, $lt: monthEnd } })
        .populate("assignedAgent", "fullName agentNumber")
        .populate(PROJECT_WITH_AGENT)
        .select("listingNumber title propertyType askingPrice status location createdAt")
        .sort({ createdAt: -1 })
        .lean(),

      SaleOffer.find({ business, ...sc.offer, createdAt: { $gte: monthStart, $lt: monthEnd } })
        .populate("listing", "title listingNumber askingPrice")
        .populate("buyer", "fullName buyerNumber")
        .populate("agent", "fullName agentNumber")
        .select("offerNumber offerAmount counterOfferAmount status validityDate createdAt")
        .sort({ createdAt: -1 })
        .lean(),

      SaleDeal.find(monthDealMatch)
        .populate("listing", "title listingNumber propertyType")
        .populate("buyer", "fullName buyerNumber phone")
        .populate("agent", "fullName agentNumber")
        .select("dealNumber agreedPrice status dealDate actualClosingDate notes createdAt updatedAt")
        .sort({ dealDate: -1 })
        .lean(),

      SalePayment.find({ business, ...sc.dealChild, status: "paid", isTakeOn: { $ne: true }, paymentDate: { $gte: monthStart, $lt: monthEnd } })
        .populate({
          path: "deal",
          select: "dealNumber agreedPrice",
          populate: [
            { path: "listing", select: "title listingNumber" },
            { path: "buyer", select: "fullName" },
          ],
        })
        .select("paymentNumber amount paymentType paymentMethod paymentDate reference")
        .sort({ paymentDate: -1 })
        .lean(),

      SaleCommission.find({ business, ...sc.commission, updatedAt: { $gte: monthStart, $lt: monthEnd } })
        .populate("agent", "fullName agentNumber")
        .populate({ path: "deal", select: "dealNumber", populate: { path: "listing", select: "title" } })
        .select("commissionNumber commissionAmount commissionRate commissionType status payoutDate updatedAt")
        .sort({ updatedAt: -1 })
        .lean(),
    ]);

    const totalRevenue = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const totalCommissions = commissions.reduce((sum, c) => sum + (c.commissionAmount || 0), 0);

    res.status(200).json({
      year,
      month,
      monthName: MONTH_NAMES[month - 1],
      listings: listings.map(withEffectiveAgent),
      offers,
      deals,
      payments,
      commissions,
      summary: {
        listings: listings.length,
        offers: offers.length,
        deals: deals.length,
        // Closed is defined by closing date (same rule as getSalesReport)
        dealsClosed: deals.filter((d) => {
          if (d.status !== "closed") return false;
          const closedAt = new Date(d.actualClosingDate || d.updatedAt);
          return closedAt >= monthStart && closedAt < monthEnd;
        }).length,
        payments: payments.length,
        totalRevenue,
        totalCommissions,
      },
    });
  } catch (err) {
    next(err);
  }
};

// Per-agent performance figures for the all-agents page, computed server-side (two aggregates)
// instead of the client paging through every deal and commission. Semantics match the page:
//   totalDeals = all deals with an agent (any status); closed/active by status;
//   totalRevenue = sum(agreedPrice) of closed deals; commPaid = paid commissions;
//   commPending = pending + approved commissions; closeRate = round(closed / total * 100).
// Agent-scoped users see only their own row (same rule as listDeals/listCommissions).
//
// ?dateFrom/?dateTo (YYYY-MM-DD, whole EAT days, inclusive) narrow it to a period:
//   deal figures   -> deals whose deal date falls in the period;
//   commPending    -> pending/approved commissions raised (created) in the period;
//   commPaid       -> the payouts actually made in the period (each payout's own date, so a commission
//                     paid in instalments counts only the slices paid inside the period, the same rows
//                     the Commission Payouts page lists). Paying out is a cash event, so it is dated by
//                     when the money went, not by when the commission was raised.
// With no dates the figures stay all-time, exactly as before.
export const getAgentsPerformance = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const bId = new mongoose.Types.ObjectId(String(business));
    const agentMatch = req.saleAgentId ? new mongoose.Types.ObjectId(String(req.saleAgentId)) : { $ne: null };
    // This file's other reports all go through reportScope for advocate restriction — this one
    // was written independently and must too, or an advocate-scoped caller sees company-wide
    // agent commission figures (the exact exposure hideCommissionFields exists to prevent).
    const sc = await reportScope(req, business);
    const range = saleDateRange(req.query?.dateFrom, req.query?.dateTo);

    const commissionPipeline = range
      ? [
          // Raised in the period and still owed, plus anything paid out in the period, in one pass.
          { $match: { business: bId, agent: agentMatch, ...sc.commission, $or: [{ createdAt: range }, { "payouts.date": range }] } },
          {
            $group: {
              _id: "$agent",
              commPending: {
                $sum: {
                  $cond: [
                    { $and: [
                      { $in: ["$status", ["pending", "approved"]] },
                      ...(range.$gte ? [{ $gte: ["$createdAt", range.$gte] }] : []),
                      ...(range.$lte ? [{ $lte: ["$createdAt", range.$lte] }] : []),
                    ] },
                    "$commissionAmount",
                    0,
                  ],
                },
              },
              commPaid: {
                $sum: {
                  $cond: [
                    { $in: ["$status", ["cancelled", "reversed"]] },
                    0,
                    { $sum: { $map: {
                      input: { $filter: { input: { $ifNull: ["$payouts", []] }, as: "p", cond: { $and: [
                        ...(range.$gte ? [{ $gte: ["$$p.date", range.$gte] }] : []),
                        ...(range.$lte ? [{ $lte: ["$$p.date", range.$lte] }] : []),
                      ] } } },
                      as: "p",
                      in: { $ifNull: ["$$p.amount", 0] },
                    } } },
                  ],
                },
              },
            },
          },
        ]
      : [
          { $match: { business: bId, agent: agentMatch, ...sc.commission } },
          {
            $group: {
              _id: "$agent",
              commPaid:    { $sum: { $cond: [{ $eq: ["$status", "paid"] }, "$commissionAmount", 0] } },
              commPending: { $sum: { $cond: [{ $in: ["$status", ["pending", "approved"]] }, "$commissionAmount", 0] } },
            },
          },
        ];

    const [dealRows, commRows] = await Promise.all([
      SaleDeal.aggregate([
        { $match: { business: bId, agent: agentMatch, ...sc.deal, ...(range && { dealDate: range }) } },
        {
          $group: {
            _id: "$agent",
            totalDeals:   { $sum: 1 },
            closedDeals:  { $sum: { $cond: [{ $eq: ["$status", "closed"] }, 1, 0] } },
            activeDeals:  { $sum: { $cond: [{ $eq: ["$status", "active"] }, 1, 0] } },
            totalRevenue: { $sum: { $cond: [{ $eq: ["$status", "closed"] }, "$agreedPrice", 0] } },
          },
        },
      ]),
      SaleCommission.aggregate(commissionPipeline),
    ]);

    const byAgent = new Map();
    const row = (id) => {
      const key = String(id);
      if (!byAgent.has(key)) {
        byAgent.set(key, { agentId: key, totalDeals: 0, closedDeals: 0, activeDeals: 0, totalRevenue: 0, commPaid: 0, commPending: 0, closeRate: 0 });
      }
      return byAgent.get(key);
    };
    for (const d of dealRows) {
      Object.assign(row(d._id), {
        totalDeals: d.totalDeals, closedDeals: d.closedDeals, activeDeals: d.activeDeals, totalRevenue: d.totalRevenue,
      });
    }
    for (const c of commRows) Object.assign(row(c._id), { commPaid: c.commPaid, commPending: c.commPending });

    const agents = [...byAgent.values()].map((a) => ({
      ...a,
      closeRate: a.totalDeals > 0 ? Math.round((a.closedDeals / a.totalDeals) * 100) : 0,
    }));

    res.status(200).json({ agents });
  } catch (err) {
    next(err);
  }
};
