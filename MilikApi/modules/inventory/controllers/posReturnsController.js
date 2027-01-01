// Customer returns and refunds against a POS sale (Square/Lightspeed style): take back some or all of
// what was bought, choose whether each item goes back on the shelf, and pay the money back the way the
// customer wants. Stock, the return record, the sale's running "returned" tallies and the books all
// change in one transaction.
import mongoose from "mongoose";
import POSSale from "../models/POSSale.js";
import POSReturn from "../models/POSReturn.js";
import POSSession from "../models/POSSession.js";
import InvProduct from "../models/InvProduct.js";
import InvPaymentMethod from "../models/InvPaymentMethod.js";
import { createError } from "../../../utils/error.js";
import { round2 } from "../../../utils/math.js";
import { resolveActiveBusinessId, currentUserId, escapeRegex, dayRangeFilter } from "../services/inventoryScope.js";
import { postStockEntries, runInvTransaction } from "../services/stockLedger.js";
import { cleanSerials, markSerialsReturned } from "../services/stockSerials.js";
import { pickFromAllocations } from "../services/stockBatches.js";
import { computeSessionTotals } from "../services/posSessionTotals.js";
import { refundForLine } from "../services/posPricing.js";
import { nextSequenceNumber } from "../../../utils/sequenceService.js";
import { postPosReturnLedger, refreshInvBalances } from "../services/inventoryAccountingService.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { readCashier } from "../services/posPins.js";
import { canSeeExpectedCash } from "../services/posBlindClose.js";
import { assertBranch } from "../services/posBranches.js";
import { attachPosEtims } from "../services/posEtims.js";
import { creditOnSale, creditReturnedBySale } from "../services/posCredit.js";
import { builtInAdminLabel, fillActor, RETURN_ACTORS } from "../services/posActor.js";

const BUILT_IN = new Set(["cash", "mpesa", "card", "credit"]);
const EPS = 1e-9;

const populateReturn = (q) =>
  q
    .populate("location", "name")
    .populate("session", "sessionNumber")
    .populate("createdBy", "name username surname otherNames")
    .populate("approvedBy", "surname otherNames");

export const createReturn = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    // PIN cashier when one is signed in; a manager approval spent by the route (requirePosRight) is on req.
    const pinCashier = await readCashier(req);
    const deviceUserId = currentUserId(req);
    const userId = pinCashier?.userId || deviceUserId;
    const approval = req.posApprovals?.refund || null;
    const { sale: saleId, lines = [], refunds = [], session: sessionId, reason } = req.body || {};

    const why = String(reason || "").trim();
    if (!why) throw createError(400, "Give a reason for the return");
    if (!mongoose.isValidObjectId(String(saleId || ""))) throw createError(400, "Choose the sale being returned");
    if (!Array.isArray(lines) || !lines.length) throw createError(400, "Choose at least one item to take back");

    const sale = await POSSale.findOne({ _id: saleId, business }).lean();
    if (!sale) throw createError(404, "Sale not found");
    if (sale.status !== "completed") throw createError(400, "A voided sale cannot be returned");
    await assertBranch(req, business, sale.location);

    // ── what is coming back ──────────────────────────────────────────────────────
    const saleLines = new Map(sale.lines.map((l) => [String(l._id), l]));
    const seen = new Set();
    const wanted = [];
    for (const r of lines) {
      const key = String(r.saleLine || "");
      const line = saleLines.get(key);
      if (!line) throw createError(400, "One of the items is not on this receipt");
      if (seen.has(key)) throw createError(400, `${line.productName} is listed twice`);
      seen.add(key);
      const qty = Number(r.qty);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const left = round2(Number(line.qty) - Number(line.qtyReturned || 0));
      if (qty > left + EPS) throw createError(400, `Only ${left} of ${line.productName} can still be returned`);
      wanted.push({ line, qty, restock: r.restock !== false, serials: r.serials });
    }
    if (!wanted.length) throw createError(400, "Enter how many of each item are coming back");

    const products = await InvProduct.find({ _id: { $in: wanted.map((w) => w.line.product) }, business }).select("trackStock").lean();
    const tracked = new Set(products.filter((p) => p.trackStock).map((p) => String(p._id)));

    const priced = wanted.map(({ line, qty, restock, serials }) => ({
      saleLine: line._id,
      product: line.product,
      productName: line.productName,
      sku: line.sku,
      qty,
      ...refundForLine(line, qty),
      costPrice: Number(line.costPrice || 0),
      restock: restock && tracked.has(String(line.product)),
      wantedSerials: serials,
    }));
    const totalRefund = round2(priced.reduce((s, l) => s + l.lineTotal, 0));
    const totalVat = round2(priced.reduce((s, l) => s + l.vatAmount, 0));
    // line by line, rounded the way each stock entry is, so the books match the stock records to the cent
    const totalCost = round2(priced.filter((l) => l.restock).reduce((s, l) => s + round2(l.qty * l.costPrice), 0));

    // ── how the money goes back ─────────────────────────────────────────────────
    const byMethod = new Map();
    const cleanRefunds = [];
    for (const p of refunds || []) {
      const method = String(p?.method || "").trim().toLowerCase();
      const amount = round2(Number(p?.amount || 0));
      if (!method || amount <= 0) continue;
      cleanRefunds.push({ method, amount, ref: String(p?.ref || "").trim().toUpperCase() });
      byMethod.set(method, round2((byMethod.get(method) || 0) + amount));
    }
    const refundTotal = round2(cleanRefunds.reduce((s, p) => s + p.amount, 0));
    if (Math.abs(refundTotal - totalRefund) > 0.009) {
      throw createError(400, `Refund KES ${totalRefund.toFixed(2)} in total (entered ${refundTotal.toFixed(2)})`);
    }
    const custom = [...byMethod.keys()].filter((m) => !BUILT_IN.has(m));
    if (custom.length) {
      const known = await InvPaymentMethod.find({ business, code: { $in: custom }, active: true }).select("code").lean();
      const ok = new Set(known.map((m) => m.code));
      const bad = custom.find((m) => !ok.has(m));
      if (bad) throw createError(400, `Unknown refund method "${bad}"`);
    }
    // Credit can only be taken off what this sale still has on the customer's account: its credit part,
    // less credit already taken back and what the customer has since paid (checked again in the transaction).
    const creditLeft = async (doc, txn = null) => {
      const back = (await creditReturnedBySale(business, [doc._id], txn)).get(String(doc._id)) || 0;
      return round2(creditOnSale(doc) - back - Number(doc.creditPaid || 0));
    };
    const creditTooMuch = (left) => createError(400, left > 0.009
      ? `Only KES ${left.toFixed(2)} of this sale is still owed on credit — refund the rest another way`
      : creditOnSale(sale) > 0 ? "Nothing on this sale is still owed on credit — refund another way" : "This sale was not on credit — refund another way");
    if (byMethod.has("credit")) {
      const left = await creditLeft(sale);
      if (byMethod.get("credit") > left + 0.009) throw creditTooMuch(left);
    }
    // Cash comes out of an open till.
    let till = null;
    if (byMethod.has("cash")) {
      if (!mongoose.isValidObjectId(String(sessionId || ""))) throw createError(400, "Choose the open till the cash comes out of");
      till = await POSSession.findOne({ _id: sessionId, business, status: "open" });
      if (!till) throw createError(400, "That till session is closed — open a till to give cash back");
      const { expectedCash } = await computeSessionTotals(till);
      if (byMethod.get("cash") > expectedCash + 0.009) {
        // under a blind close the cashier is not told what the drawer should hold
        throw createError(400, (await canSeeExpectedCash(req, business))
          ? `Not enough cash in the till (KES ${expectedCash.toFixed(2)} expected)`
          : "Not enough cash in the till for that refund — refund another way");
      }
    } else if (sessionId && mongoose.isValidObjectId(String(sessionId))) {
      till = await POSSession.findOne({ _id: sessionId, business }).select("_id").lean();
    }

    const returnNumber = await nextSequenceNumber(business, "pos_return", "RTN");

    const { ret, touched } = await runInvTransaction(async (txn) => {
      // Re-read the sale inside the transaction: two returns at once can't both take the last item.
      // Cash leaving a till stamps it like a sale does, so a close running at the same moment either
      // counts this refund or this return fails with "till closed" — never missed.
      if (byMethod.has("cash")) {
        const stamped = await POSSession.updateOne({ _id: till._id, business, status: "open" }, { $set: { lastSaleAt: new Date() } }, { session: txn });
        if (!stamped.matchedCount) throw createError(400, "That till was closed — open a till to give cash back");
      }
      const doc = await POSSale.findOne({ _id: sale._id, business, status: "completed" }).session(txn);
      if (!doc) throw createError(400, "This sale was voided");
      if (byMethod.has("credit")) {
        const left = await creditLeft(doc, txn);
        if (byMethod.get("credit") > left + 0.009) throw creditTooMuch(left);
      }
      for (const l of priced) {
        const line = doc.lines.id(l.saleLine);
        const left = Number(line.qty) - Number(line.qtyReturned || 0);
        if (l.qty > left + EPS) throw createError(409, `${line.productName} was returned by someone else just now — reload the sale`);
        line.qtyReturned = round2(Number(line.qtyReturned || 0) + l.qty);
        line.amountReturned = round2(Number(line.amountReturned || 0) + l.lineTotal);
        line.vatReturned = round2(Number(line.vatReturned || 0) + l.vatAmount);
        // batch-tracked: the units come out of the batches the line was sold from (latest first)
        const picks = pickFromAllocations(line.batches, l.qty, { used: (a) => a.qtyReturned, fromEnd: true });
        for (const p of picks) if (p.index >= 0) line.batches[p.index].qtyReturned = round2(Number(line.batches[p.index].qtyReturned || 0) + p.qty);
        l.batches = picks.map(({ batchNumber, expiryDate, qty }) => ({ batchNumber, expiryDate, qty }));
        // serial-tracked: which of the units sold are coming back (all of what's left when it's all of them)
        if (line.serials?.length) {
          const back = new Set(line.serialsReturned || []);
          const left = line.serials.filter((x) => !back.has(x));
          const asked = cleanSerials(l.wantedSerials);
          let pick = asked;
          if (!asked.length) {
            if (l.qty !== left.length) throw createError(400, `Pick which ${line.productName} serial numbers are coming back`);
            pick = left;
          }
          const bad = pick.find((x) => !left.includes(x));
          if (bad) throw createError(400, `${bad} was not sold on this receipt (or is already back)`);
          if (pick.length !== l.qty || new Set(pick).size !== pick.length) throw createError(400, `Pick ${l.qty} ${line.productName} serial number${l.qty === 1 ? "" : "s"}`);
          line.serialsReturned = [...(line.serialsReturned || []), ...pick];
          l.serials = pick;
        }
        delete l.wantedSerials;
      }
      doc.returnedTotal = round2(Number(doc.returnedTotal || 0) + totalRefund);
      await doc.save({ session: txn });

      const retId = new mongoose.Types.ObjectId();
      const restock = priced.filter((l) => l.restock);
      if (restock.length) {
        await postStockEntries(
          restock.map((l) => ({
            business,
            location: String(sale.location),
            product: String(l.product),
            type: "return",
            qty: l.qty,
            unitCost: l.costPrice,
            costMode: "in",
            batches: l.batches || [],
            serials: l.serials || [],
            reference: returnNumber,
            posSale: sale._id,
            notes: `Customer return ${returnNumber} of ${sale.receiptNumber}: ${why}`,
            createdBy: userId,
          })),
          { session: txn }
        );
      }

      // damaged units don't go back on the shelf, but the record shows they came back
      for (const l of priced.filter((x) => !x.restock && x.serials?.length)) {
        await markSerialsReturned({ business, product: l.product, serials: l.serials, reference: returnNumber, session: txn });
      }

      const [created] = await POSReturn.create([{
        _id: retId,
        business,
        returnNumber,
        sale: sale._id,
        receiptNumber: sale.receiptNumber,
        location: sale.location,
        session: till?._id || null,
        lines: priced,
        refunds: cleanRefunds,
        totalNet: round2(totalRefund - totalVat),
        totalVat,
        totalRefund,
        totalCost,
        reason: why,
        customerName: sale.customerName || "",
        customerPhone: sale.customerPhone || "",
        createdBy: userId || null,
        ...(builtInAdminLabel(req, pinCashier) ? { createdByName: builtInAdminLabel(req, pinCashier) } : {}),
        deviceUser: pinCashier ? deviceUserId : null,
        approvedBy: approval?.userId || null,
      }], { session: txn });

      const accountIds = await postPosReturnLedger({ businessId: business, ret: created, userId, session: txn });
      return { ret: created, touched: accountIds };
    });

    await refreshInvBalances(business, touched);
    logAuditEvent({
      req, company: business, actor: { id: userId, name: pinCashier?.name },
      action: "inventory.pos.return",
      category: "inventory",
      severity: "important",
      targetType: "POSReturn",
      targetId: ret._id,
      targetName: ret.returnNumber,
      message: `Return ${ret.returnNumber} of ${sale.receiptNumber}: refunded KES ${totalRefund.toFixed(2)} (${why})${approval ? `, approved by ${approval.name}` : ""}`,
      metadata: { approvedBy: approval?.userId || null, deviceUser: pinCashier ? deviceUserId : null },
    });
    const full = await populateReturn(POSReturn.findById(ret._id)).lean();
    await attachPosEtims(full, { business, kind: "return" }); // KRA credit note after commit; never fails the refund
    res.status(201).json({ success: true, data: fillActor(full, RETURN_ACTORS) });
  } catch (err) { next(err); }
};

export const listReturns = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };
    if (req.query.sale && mongoose.isValidObjectId(String(req.query.sale))) filter.sale = String(req.query.sale);
    if (req.query.session && mongoose.isValidObjectId(String(req.query.session))) filter.session = String(req.query.session);
    if (req.query.location && mongoose.isValidObjectId(String(req.query.location))) filter.location = String(req.query.location);
    const range = dayRangeFilter({ from: req.query.from, to: req.query.to });
    if (range) filter.createdAt = range;
    const term = String(req.query.search || "").trim();
    if (term) {
      const rx = new RegExp(escapeRegex(term), "i");
      filter.$or = [{ returnNumber: rx }, { receiptNumber: rx }, { customerName: rx }, { customerPhone: rx }];
    }
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 1000);
    const page = Math.max(Number(req.query.page || 1), 1);
    const match = { ...filter, business: new mongoose.Types.ObjectId(String(business)) };
    for (const k of ["sale", "session", "location"]) if (typeof match[k] === "string") match[k] = new mongoose.Types.ObjectId(match[k]);
    const [data, total, [agg]] = await Promise.all([
      populateReturn(POSReturn.find(filter)).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      POSReturn.countDocuments(filter),
      POSReturn.aggregate([{ $match: match }, { $group: { _id: null, refunded: { $sum: "$totalRefund" }, vat: { $sum: "$totalVat" } } }]),
    ]);
    data.forEach((r) => fillActor(r, RETURN_ACTORS));
    res.json({
      success: true, data, total, page, pages: Math.max(1, Math.ceil(total / limit)),
      summary: { refunded: round2(agg?.refunded || 0), vat: round2(agg?.vat || 0) },
    });
  } catch (err) { next(err); }
};

export const getReturn = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    if (!mongoose.isValidObjectId(req.params.id)) throw createError(404, "Return not found");
    const doc = await populateReturn(POSReturn.findOne({ _id: req.params.id, business })).lean();
    if (!doc) throw createError(404, "Return not found");
    res.json({ success: true, data: fillActor(doc, RETURN_ACTORS) });
  } catch (err) { next(err); }
};
