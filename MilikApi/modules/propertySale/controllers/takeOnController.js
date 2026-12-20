// Take-on import: brings in sales a company made BEFORE it started using Milik, one row per sale.
// Each row becomes, together:
//   • the buyer (matched on ID number, else phone; created when new)
//   • the sale (SaleDeal, isTakeOn) on the unit, which is marked under contract so it can't be booked again
//   • one "Paid before going live on Milik" payment (SalePayment, isTakeOn) for the total paid so far
//   • the payment plan: instalment 1 = what was paid before go-live (already settled), then the balance
//     split into the remaining instalments, so reminders, aging and statements work like any other sale.
// Nothing is posted to the books: sale income is booked when cash is received, and this money was
// received (and booked) in the old system. No commissions are created: those were settled there too.
// POST /sale/deals/take-on?dryRun=1 checks every row (units free, buyers, totals) without saving anything.
import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import { round2 } from "../../../utils/math.js";
import { resolvePhone } from "../../../utils/phone.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import SaleDeal from "../models/SaleDeal.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleProject from "../models/SaleProject.js";
import SalePayment from "../models/SalePayment.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import { currentUserId, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import { clean, isBlank, loadRefs, norm, optionalNonNegative, parseDateCell, resolveRef, withImportLock } from "./bulkImportController.js";

const MAX_ROWS = 1000;
const PAYMENT_PLANS = ["cash", "installment", "mortgage", "off_plan"];
const CI_COLLATION = { locale: "en", strength: 2 };

const addMonths = (date, n) => {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  // 31 Jan + 1 month = 28/29 Feb, not 3 Mar
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
};

const positiveInt = (v, label, fallback) => {
  if (isBlank(v)) return fallback;
  const n = Number(String(v).replace(/,/g, ""));
  if (!Number.isInteger(n) || n < 1) throw new Error(`${label} must be a whole number of 1 or more`);
  return n;
};

// The balance split into `count` instalments `every` months apart; the last one takes the rounding.
export const splitBalance = (balance, count, firstDue, every) => {
  const each = round2(balance / count);
  return Array.from({ length: count }, (_, i) => ({
    dueDate: addMonths(firstDue, i * every),
    amount: i === count - 1 ? round2(balance - each * (count - 1)) : each,
  }));
};

// Everything a row needs, checked before anything is written. Throws with a plain message.
const checkRow = (row, ctx) => {
  // ── unit ──
  if (isBlank(row.unit)) throw new Error("Unit is required");
  let listing = ctx.listingsByNumber.get(norm(row.unit));
  if (!listing) {
    let candidates = ctx.listingsByUnit.get(norm(row.unit)) || [];
    if (!isBlank(row.project)) {
      const project = resolveRef(ctx.projectRefs, row.project, "Project", "project number (e.g. PRJ001)");
      if (project.error) throw new Error(project.error);
      candidates = candidates.filter((l) => String(l.project) === String(project.doc._id));
    }
    if (candidates.length > 1) throw new Error(`Unit "${clean(row.unit)}" is in ${candidates.length} projects - fill in the Project column`);
    listing = candidates[0];
  }
  if (!listing) throw new Error(`Unit "${clean(row.unit)}" not found${isBlank(row.project) ? "" : ` in ${clean(row.project)}`} - add it under Units first`);
  if (["sold", "under_contract"].includes(listing.status)) throw new Error(`Unit ${listing.listingNumber} already has a sale`);
  if (listing.acceptedOffer) throw new Error(`Unit ${listing.listingNumber} is reserved for an accepted offer - release it first`);
  const project = listing.project ? ctx.projectsById.get(String(listing.project)) : null;
  if (project?.collectionMode === "deposit_only") throw new Error(`${project.name} collects deposits only - its sales can't be brought in this way`);
  if (project?.owner) throw new Error(`${project.name} sells on behalf of an owner - ask Milik support to bring these sales in`);

  // ── buyer ──
  if (isBlank(row.buyerName)) throw new Error("Buyer Name is required");
  const { value: phone, error: phoneError } = resolvePhone(row.buyerPhone, { allowInternational: true });
  if (phoneError) throw new Error(`Buyer Phone: ${phoneError}`);
  const idNumber = clean(row.buyerIdNumber);
  if (!idNumber && !phone) throw new Error("Buyer Phone or ID / Passport is required, so the buyer can be matched");

  // ── money ──
  const agreedPrice = optionalNonNegative(row.agreedPrice, "Agreed Price");
  if (!agreedPrice) throw new Error("Agreed Price is required");
  const paid = round2(optionalNonNegative(row.paidBeforeGoLive, "Paid Before Go-Live") ?? 0);
  if (paid > agreedPrice) throw new Error("Paid Before Go-Live is more than the Agreed Price");
  const balance = round2(agreedPrice - paid);

  const saleDate = parseDateCell(row.saleDate, "Sale Date");
  if (!saleDate) throw new Error("Sale Date is required");
  if (saleDate > ctx.now) throw new Error("Sale Date can't be in the future");
  const asAt = parseDateCell(row.balanceAsAt, "Balance As At") || ctx.today;
  if (asAt < saleDate) throw new Error("Balance As At can't be before the Sale Date");
  if (asAt > ctx.now) throw new Error("Balance As At can't be in the future");

  const paymentPlan = isBlank(row.paymentPlan) ? "installment" : norm(row.paymentPlan).replace(/[\s-]+/g, "_").replace(/^instalment$/, "installment");
  if (!PAYMENT_PLANS.includes(paymentPlan)) throw new Error(`Payment Plan must be one of: ${PAYMENT_PLANS.join(", ")}`);

  let instalments = [];
  if (balance > 0) {
    const count = positiveInt(row.instalments, "Instalments", 1);
    if (count > 360) throw new Error("Instalments can't be more than 360");
    const firstDue = parseDateCell(row.firstDueDate, "First Due Date");
    if (!firstDue) throw new Error("First Due Date is required while a balance is owed");
    const every = positiveInt(row.monthsBetween, "Months Between", 1);
    instalments = splitBalance(balance, count, firstDue, every);
  }

  const agent = resolveRef(ctx.agentRefs, row.agent, "Agent", "agent number (e.g. AGT001)");
  if (agent.error) throw new Error(agent.error);

  return {
    listing, project, phone, idNumber, agreedPrice, paid, balance, saleDate, asAt, paymentPlan, instalments,
    agentId: agent.doc?._id || null,
    buyerName: clean(row.buyerName),
    buyerEmail: clean(row.buyerEmail).toLowerCase(),
    oldReference: clean(row.oldReference),
    notes: clean(row.notes),
  };
};

// Existing buyer for the row: ID number first, else phone (and then the name must agree, so a shared
// or mistyped phone never attaches a sale to the wrong person).
const matchBuyer = (c, ctx) => {
  const byId = c.idNumber && ctx.buyersById.get(norm(c.idNumber));
  if (byId) return byId;
  const byPhone = c.phone && ctx.buyersByPhone.get(c.phone);
  if (byPhone && norm(byPhone.fullName) !== norm(c.buyerName)) {
    throw new Error(`Phone ${c.phone} belongs to ${byPhone.fullName} (${byPhone.buyerNumber}) - check the name or the phone`);
  }
  return byPhone || null;
};

const loadContext = async (business, rows) => {
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const ids = [...new Set(rows.map((r) => clean(r?.buyerIdNumber)).filter(Boolean))];
  const phones = [...new Set(rows.map((r) => resolvePhone(r?.buyerPhone, { allowInternational: true }).value).filter(Boolean))];
  const buyerOr = [...(ids.length ? [{ idNumber: { $in: ids } }] : []), ...(phones.length ? [{ phone: { $in: phones } }] : [])];

  const [listings, projectRefs, projects, agentRefs, buyers] = await Promise.all([
    SaleListing.find({ business }).select("_id listingNumber unitNumber title project status acceptedOffer").lean(),
    loadRefs(SaleProject, business, "projectNumber", "name"),
    SaleProject.find({ business }).select("_id name owner collectionMode").lean(),
    rows.some((r) => !isBlank(r?.agent)) ? loadRefs(SaleAgent, business, "agentNumber", "fullName") : null,
    buyerOr.length ? SaleBuyer.find({ business, $or: buyerOr }).collation(CI_COLLATION).select("_id buyerNumber fullName idNumber phone").lean() : [],
  ]);

  const listingsByNumber = new Map();
  const listingsByUnit = new Map();
  for (const l of listings) {
    listingsByNumber.set(norm(l.listingNumber), l);
    const key = norm(l.unitNumber || l.title);
    if (key) listingsByUnit.set(key, [...(listingsByUnit.get(key) || []), l]);
  }
  const buyersById = new Map();
  const buyersByPhone = new Map();
  for (const b of buyers) {
    if (b.idNumber) buyersById.set(norm(b.idNumber), b);
    if (b.phone) buyersByPhone.set(b.phone, b);
  }
  return {
    now, today, listingsByNumber, listingsByUnit, projectRefs, agentRefs, buyersById, buyersByPhone,
    projectsById: new Map(projects.map((p) => [String(p._id), p])),
  };
};

// Writes one checked row. Anything written is undone if a later step fails, so a row is all or nothing.
const saveRow = async ({ business, userId, c, ctx }) => {
  const created = { buyer: null, deal: null, payment: null, claimed: false };
  try {
    let buyer = matchBuyer(c, ctx);
    if (!buyer) {
      const doc = await SaleBuyer.create({
        business, buyerNumber: await generateSequentialNumber(SaleBuyer, business, "BYR"),
        fullName: c.buyerName, idNumber: c.idNumber, phone: c.phone, email: c.buyerEmail,
        source: "other", notes: "Brought in with the take-on of existing sales", createdBy: userId, updatedBy: userId,
      });
      created.buyer = doc._id;
      buyer = { _id: doc._id, buyerNumber: doc.buyerNumber, fullName: doc.fullName, idNumber: doc.idNumber, phone: doc.phone };
      // the same buyer on a later row (a second unit) is matched, not created twice
      if (buyer.idNumber) ctx.buyersById.set(norm(buyer.idNumber), buyer);
      if (buyer.phone) ctx.buyersByPhone.set(buyer.phone, buyer);
    }

    // the unit: claimed atomically, so a sale made on screen at the same moment can't double-book it
    const claimed = await SaleListing.findOneAndUpdate(
      { _id: c.listing._id, business, status: { $nin: ["sold", "under_contract"] }, acceptedOffer: null },
      { $set: { status: "under_contract", updatedBy: userId } },
    ).select("status").lean();
    if (!claimed) throw new Error(`Unit ${c.listing.listingNumber} was just sold or reserved - check it and import this row again`);
    created.claimed = claimed.status;

    const noteParts = ["Sale made before going live on Milik (take-on)"];
    if (c.oldReference) noteParts.push(`old ref ${c.oldReference}`);
    if (c.notes) noteParts.push(c.notes);
    const deal = await SaleDeal.create({
      business, dealNumber: await generateSequentialNumber(SaleDeal, business, "DL"),
      listing: c.listing._id, buyer: buyer._id, agent: c.agentId,
      agreedPrice: c.agreedPrice, paymentPlan: c.paymentPlan, dealDate: c.saleDate,
      status: "active", collectionMode: "full_price", isTakeOn: true,
      notes: noteParts.join(" · "), createdBy: userId, updatedBy: userId,
    });
    created.deal = deal._id;

    let payment = null;
    if (c.paid > 0) {
      payment = await SalePayment.create({
        business, paymentNumber: await generateSequentialNumber(SalePayment, business, "PMT"),
        deal: deal._id, listing: c.listing._id, buyer: buyer._id,
        paymentType: "installment", paymentMethod: "other", amount: c.paid, paymentDate: c.asAt,
        status: "paid", confirmedAt: new Date(), confirmedBy: userId, isTakeOn: true,
        reference: c.oldReference,
        notes: `Paid before going live on Milik - total as at ${c.asAt.toISOString().slice(0, 10)}`,
        createdBy: userId, updatedBy: userId,
      });
      created.payment = payment._id;
    }

    const schedule = [];
    if (payment) {
      schedule.push({
        dueDate: c.asAt, expectedAmount: c.paid, description: "Paid before going live on Milik",
        status: "paid", amountPaid: c.paid, linkedPayment: payment._id,
        linkedPayments: [{ payment: payment._id, amount: c.paid, linkedAt: new Date() }],
      });
    }
    c.instalments.forEach((it, i) => schedule.push({
      dueDate: it.dueDate, expectedAmount: it.amount,
      description: `Instalment ${i + 1} of ${c.instalments.length}`,
      status: it.dueDate < ctx.today ? "overdue" : "upcoming",
    }));
    if (schedule.length) {
      await SalePaymentSchedule.insertMany(schedule.map((s, i) => ({
        ...s, business, deal: deal._id, installmentNumber: i + 1, createdBy: userId, updatedBy: userId,
      })));
    }
    return { deal, buyer, buyerIsNew: Boolean(created.buyer) };
  } catch (err) {
    const undo = await Promise.allSettled([
      created.deal ? SalePaymentSchedule.deleteMany({ business, deal: created.deal }) : null,
      created.payment ? SalePayment.deleteOne({ _id: created.payment, business }) : null,
      created.deal ? SaleDeal.deleteOne({ _id: created.deal, business }) : null,
      created.claimed ? SaleListing.updateOne({ _id: c.listing._id, business, status: "under_contract" }, { $set: { status: created.claimed } }) : null,
      created.buyer ? SaleBuyer.deleteOne({ _id: created.buyer, business }) : null,
    ]);
    undo.forEach((r) => { if (r.status === "rejected") console.error("[propertySale] take-on row undo failed:", r.reason); });
    if (created.buyer) {
      ctx.buyersById.forEach((b, k) => { if (String(b._id) === String(created.buyer)) ctx.buyersById.delete(k); });
      ctx.buyersByPhone.forEach((b, k) => { if (String(b._id) === String(created.buyer)) ctx.buyersByPhone.delete(k); });
    }
    throw err;
  }
};

const importTakeOnHandler = async (req, res, next) => {
  try {
    const business = new mongoose.Types.ObjectId(String(resolveActiveBusinessId(req)));
    const userId = currentUserId(req);
    const dryRun = ["1", "true"].includes(String(req.query.dryRun || ""));
    const rows = req.body;
    if (!Array.isArray(rows) || rows.length === 0) return next(createError(400, "No sales provided"));
    if (rows.length > MAX_ROWS) return next(createError(400, `Maximum ${MAX_ROWS} sales per import`));

    const ctx = await loadContext(business, rows);
    const successful = [];
    const failed = [];
    const unitsInFile = new Map();
    const totals = { sales: 0, agreedPrice: 0, paid: 0, balance: 0, newBuyers: 0 };

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] && typeof rows[i] === "object" ? rows[i] : {};
      const rowNo = Number(row._row) || i + 1;
      const label = `${clean(row.unit)} · ${clean(row.buyerName)}`;
      try {
        const c = checkRow(row, ctx);
        const seen = unitsInFile.get(String(c.listing._id));
        if (seen) throw new Error(`Unit ${c.listing.listingNumber} is also on row ${seen}`);
        unitsInFile.set(String(c.listing._id), rowNo);

        let dealNumber = "";
        let buyerIsNew;
        if (dryRun) {
          buyerIsNew = !matchBuyer(c, ctx);
        } else {
          const saved = await saveRow({ business, userId, c, ctx });
          dealNumber = saved.deal.dealNumber;
          buyerIsNew = saved.buyerIsNew;
          c.listing.status = "under_contract";
        }
        totals.sales += 1;
        totals.agreedPrice = round2(totals.agreedPrice + c.agreedPrice);
        totals.paid = round2(totals.paid + c.paid);
        totals.balance = round2(totals.balance + c.balance);
        if (buyerIsNew) totals.newBuyers += 1;
        successful.push({ row: rowNo, label, dealNumber, unit: c.listing.listingNumber, agreedPrice: c.agreedPrice, paid: c.paid, balance: c.balance, buyerIsNew });
      } catch (err) {
        failed.push({ row: rowNo, label, error: err.message });
      }
    }

    if (!dryRun && successful.length) {
      logAuditEvent({
        req, company: business, actor: { id: userId },
        action: "propertySale.deals.take_on_import", category: "propertySale", severity: "important",
        targetType: "SaleDeal", targetName: `${successful.length} sales`,
        message: `Brought in ${successful.length} existing sales: price ${totals.agreedPrice}, paid before go-live ${totals.paid}, still owed ${totals.balance}`,
        metadata: { totals, deals: successful.map((s) => s.dealNumber), failedRows: failed.length },
      });
    }
    res.status(200).json({ dryRun, successful, failed, total: rows.length, totals });
  } catch (err) {
    next(err);
  }
};

export const importTakeOnSales = withImportLock("take-on", importTakeOnHandler);
