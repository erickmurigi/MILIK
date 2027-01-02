import mongoose from "mongoose";
import POSSale from "../models/POSSale.js";
import POSSession from "../models/POSSession.js";
import POSReturn from "../models/POSReturn.js";
import InvProduct from "../models/InvProduct.js";
import InvStockEntry from "../models/InvStockEntry.js";
import InvPOSSettings from "../models/InvPOSSettings.js";
import POSMpesaRequest from "../models/POSMpesaRequest.js";
import { createError } from "../../../utils/error.js";
import { round2 } from "../../../utils/math.js";
import {
  resolveActiveBusinessId,
  currentUserId,
  escapeRegex,
  dayRangeFilter,
} from "../services/inventoryScope.js";
import { postStockEntries, runInvTransaction } from "../services/stockLedger.js";
import { priceSale } from "../services/posPricing.js";
import { nextSequenceNumber } from "../../../utils/sequenceService.js";
import { postPosSaleLedger, reversePosSaleLedger, refreshInvBalances } from "../services/inventoryAccountingService.js";
import { resolveVoidDate } from "../../../services/ledgerPostingService.js";
import { attachResolvedCompany } from "../../../controllers/verifyToken.js";
import { hasCompanyActionPermission, isSystemAdminUser } from "../../../utils/permissionControl.js";
import InvPaymentMethod from "../models/InvPaymentMethod.js";
import { andInto, saleSearchFilter } from "../services/inventorySearch.js";
import { phoneSearchRegex } from "../../../utils/listSearch.js";
import { claimPaymentReference, releasePaymentReference } from "../../../services/paymentReferenceGuard.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { assertBranch } from "../services/posBranches.js";
import { readCashier, consumeApproval, hasApprovalToken, subjectCan } from "../services/posPins.js";
import { normalizePhone, customerKeyOf, creditPosition } from "../services/posCredit.js";
import { attachPosEtims, cleanCustomerPin, posEtimsListFilter } from "../services/posEtims.js";
import { builtInAdminLabel, fillActor, SALE_ACTORS } from "../services/posActor.js";

const BUILT_IN_PAYMENT_CODES = new Set(["cash", "mpesa", "card", "credit"]);


const populateSale = (q) =>
  q
    .populate("location", "name type")
    .populate("session", "sessionNumber openedAt")
    .populate("cashier", "name username surname otherNames")
    .populate("voidedBy", "name username surname otherNames")
    .populate("approvedBy", "surname otherNames")
    .populate("voidApprovedBy", "surname otherNames")
    .populate("creditApprovedBy", "surname otherNames");

export const listSales = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };

    if (req.query.status) filter.status = String(req.query.status).trim();
    if (req.query.location && mongoose.Types.ObjectId.isValid(String(req.query.location))) {
      filter.location = String(req.query.location);
    }
    if (req.query.session && mongoose.Types.ObjectId.isValid(String(req.query.session))) {
      filter.session = String(req.query.session);
    }
    if (req.query.cashier && mongoose.Types.ObjectId.isValid(String(req.query.cashier))) {
      filter.cashier = String(req.query.cashier);
    }
    if (req.query.method) filter["payments.method"] = String(req.query.method).trim().toLowerCase();
    if (req.query.receiptNumber) {
      filter.receiptNumber = new RegExp(escapeRegex(String(req.query.receiptNumber).trim()), "i");
    }
    if (req.query.customer) {
      const term = String(req.query.customer).trim();
      const rx = new RegExp(escapeRegex(term), "i");
      // Only match customerPhone when the term is phone-like (6+ digits) — otherwise a short numeric
      // term becomes a substring match against every customer's raw phone digits.
      const phone = phoneSearchRegex(term);
      filter.$or = [{ customerName: rx }, ...(phone ? [{ customerPhone: phone }] : [])];
    }
    // free-text search: receipt number, customer name / phone, notes
    andInto(filter, saleSearchFilter(req.query.search));
    andInto(filter, posEtimsListFilter(req.query.etims)); // KRA eTIMS status filter
    const dayRange = dayRangeFilter(req.query);
    if (dayRange) filter.createdAt = dayRange;

    const limit = Math.min(Math.max(Number(req.query.limit || 30), 1), 1000);
    const page = Math.max(Number(req.query.page || 1), 1);
    const skip = (page - 1) * limit;

    const [sales, total] = await Promise.all([
      populateSale(POSSale.find(filter))
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      POSSale.countDocuments(filter),
    ]);

    sales.forEach((s) => fillActor(s, SALE_ACTORS));
    res.json({ success: true, data: sales, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
};

export const getSale = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const sale = await populateSale(POSSale.findOne({ _id: req.params.id, business })).lean();
    if (!sale) throw createError(404, "Sale not found");
    res.json({ success: true, data: fillActor(sale, SALE_ACTORS) });
  } catch (err) {
    next(err);
  }
};

// Can the person at the till (the PIN cashier when one is signed in) change prices / discount above the
// limit? Asked only when a line needs it.
const canOverridePrices = async (req, subject) => {
  if (isSystemAdminUser(subject)) return true;
  const company = await attachResolvedCompany(req);
  return hasCompanyActionPermission({ user: subject, company, moduleKey: "inventory", resource: "pos-terminal", action: "override" });
};

export const createSale = async (req, res, next) => {
  const claimedRefs = [];
  const saleId = new mongoose.Types.ObjectId();
  let business = null;
  try {
    business = resolveActiveBusinessId(req);
    // Till PINs: with a cashierToken the sale is the PIN person's (their rights, their name on it) and the
    // signed-in account is kept as deviceUser. Without one, nothing changes.
    const pinCashier = await readCashier(req);
    const deviceUserId = currentUserId(req);
    const userId = pinCashier?.userId || deviceUserId;
    const {
      location, session, lines = [], payments = [],
      customerName, customerPhone, notes,
    } = req.body;

    if (!location || !mongoose.Types.ObjectId.isValid(String(location))) {
      throw createError(400, "Valid location is required");
    }
    if (!session || !mongoose.Types.ObjectId.isValid(String(session))) {
      throw createError(400, "Valid session is required");
    }
    if (!Array.isArray(lines) || !lines.length) throw createError(400, "At least one sale line is required");
    if (!Array.isArray(payments) || !payments.length) throw createError(400, "At least one payment is required");

    for (const line of lines) {
      if (!line.product || !mongoose.Types.ObjectId.isValid(String(line.product))) {
        throw createError(400, "Each line must have a valid product");
      }
      const qty = Number(line.qty);
      if (!Number.isFinite(qty) || qty <= 0) throw createError(400, "Line qty must be positive");
    }

    const lineProductIds = [...new Set(lines.map((l) => String(l.product)))];
    // the branch check runs alongside the reads (one round trip less at the till); its error is still
    // raised only after the session checks, in the same order as before
    const branchCheck = assertBranch(req, business, location).then(() => null, (err) => err);
    const [openSession, settings, methodDocs, productDocs] = await Promise.all([
      POSSession.findOne({ _id: session, business, status: "open" }).select("location").lean(),
      InvPOSSettings.findOne({ business }).select("pricesIncludeVat maxDiscountPercent maxDiscountType maxDiscountAmount allowExpiredSale").lean(),
      InvPaymentMethod.find({ business, active: true }).select("code name requireRef refLabel").lean(),
      InvProduct.find({ _id: { $in: lineProductIds }, business, active: true }).lean(),
    ]);
    if (!openSession) throw createError(400, "This till session is not open");
    if (String(openSession.location) !== String(location)) {
      throw createError(400, "This till session belongs to another location");
    }
    const branchErr = await branchCheck;
    if (branchErr) throw branchErr;
    const productMap = new Map(productDocs.map((p) => [String(p._id), p]));
    for (const id of lineProductIds) {
      if (!productMap.has(id)) throw createError(404, "A product on this sale was not found or is inactive");
      const p = productMap.get(id);
      if (p.sellOnPos === false) throw createError(400, `${p.name} is not sold at the till`);
    }

    // ── Price every line by the rules, never by what the screen claims ─────────────
    const pricesIncludeVat = Boolean(settings?.pricesIncludeVat);
    const maxDiscountPercent = Number(settings?.maxDiscountPercent ?? 100);
    // the limit is a % of the item's price, or a fixed amount off each item
    const limitByAmount = settings?.maxDiscountType === "amount";
    const maxDiscountAmount = Math.max(0, Number(settings?.maxDiscountAmount) || 0);
    const limitText = limitByAmount ? `KES ${maxDiscountAmount.toLocaleString("en-KE")} off an item` : `${maxDiscountPercent}%`;
    let needsOverride = false;
    const rawLines = lines.map((line) => {
      const product = productMap.get(String(line.product));
      const listPrice = Number(product.sellingPrice) || 0;
      const unitPrice = line.unitPrice !== undefined && line.unitPrice !== null && line.unitPrice !== "" ? Number(line.unitPrice) : listPrice;
      const discount = Number(line.discount || 0);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) throw createError(400, `Invalid price for ${product.name}`);
      if (!Number.isFinite(discount) || discount < 0) throw createError(400, `Invalid discount for ${product.name}`);
      if (discount > unitPrice) throw createError(400, `The discount on ${product.name} is more than its price`);
      const priceChanged = Math.abs(unitPrice - listPrice) > 0.005;
      const allowed = limitByAmount ? Math.min(unitPrice, maxDiscountAmount) : round2((unitPrice * maxDiscountPercent) / 100);
      const overLimit = unitPrice > 0 && discount > allowed + 0.005;
      // the product's own rules: no discounts at all, or a lowest price it may go for
      const noDiscount = product.allowDiscount === false && discount > 0.005;
      const belowFloor = Number(product.minPrice) > 0 && unitPrice - discount < Number(product.minPrice) - 0.005;
      if (priceChanged || overLimit || noDiscount || belowFloor) needsOverride = true;
      return {
        product: String(line.product),
        productName: product.name,
        sku: product.sku || "",
        qty: Number(line.qty),
        unitPrice,
        discount,
        vatRate: Number(product.vatRate) || 0,
        priceOverridden: priceChanged || overLimit || noDiscount || belowFloor,
        trackStock: Boolean(product.trackStock),
        serials: line.serials, // serial-tracked: the units handed over (the stock engine checks them)
      };
    });
    const overrideAllowed = !needsOverride || (await canOverridePrices(req, pinCashier?.subject || req.user));
    const needApproval = (action, message) => Object.assign(createError(403, message), { data: { code: "APPROVAL_REQUIRED", approvalAction: action } });
    if (!overrideAllowed && !hasApprovalToken(req, "override")) {
      throw needApproval("override", `Changing a price, a discount above ${limitText}, or selling below a product's lowest price needs a manager`);
    }
    const priced = priceSale(rawLines, { pricesIncludeVat });
    const { grandTotal } = priced;
    if (grandTotal <= 0) throw createError(400, "The sale total must be more than zero");

    // ── Payments: only cash can be over the total (the excess is change) ─────────
    const validCodes = methodDocs.length
      ? new Set(methodDocs.map((m) => String(m.code).toLowerCase()))
      : BUILT_IN_PAYMENT_CODES;
    const methodByCode = new Map(methodDocs.map((m) => [String(m.code).toLowerCase(), m]));
    // M-Pesa prompts sent from the till (POSMpesaRequest): the amount and the M-Pesa code come from the
    // paid request, never from the screen, and the request is marked used inside the sale's transaction.
    const stkIds = payments.map((p) => p?.stkRequest).filter(Boolean).map(String);
    if (new Set(stkIds).size !== stkIds.length) throw createError(400, "The same M-Pesa payment is on this sale twice");
    if (stkIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) throw createError(400, "Invalid M-Pesa payment");
    const stkDocs = stkIds.length ? await POSMpesaRequest.find({ _id: { $in: stkIds }, business }).lean() : [];
    const stkById = new Map(stkDocs.map((r) => [String(r._id), r]));
    const payLines = payments.map((p) => {
      if (p?.stkRequest) {
        const r = stkById.get(String(p.stkRequest));
        if (!r) throw createError(404, "That M-Pesa payment was not found");
        if (r.status === "used") throw createError(409, "That M-Pesa payment is already on another sale");
        if (r.status !== "paid") throw createError(400, "That M-Pesa payment has not been received yet");
        if (String(r.location) !== String(location)) throw createError(400, "That M-Pesa payment was taken at another branch");
        if (!validCodes.has("mpesa")) throw createError(400, "The M-Pesa payment method is switched off in Payment Methods");
        return { method: "mpesa", amount: round2(r.paidAmount || r.amount), ref: r.receiptNumber || r.checkoutRequestId };
      }
      const method = String(p.method || "").toLowerCase();
      const amount = round2(Number(p.amount));
      if (!validCodes.has(method)) throw createError(400, `Invalid payment method "${p.method}"`);
      if (!Number.isFinite(amount) || amount <= 0) throw createError(400, "Each payment amount must be greater than zero");
      const ref = p.ref ? String(p.ref).trim() : "";
      const def = methodByCode.get(method);
      if (def?.requireRef && !ref) throw createError(400, `${def.refLabel || "A reference"} is required for ${def.name}`);
      return { method, amount, ref };
    });
    // ── Credit: lending the shop's money. The customer must be someone we can find again (name + phone),
    // the person at the till needs the "Sell on credit" right (else a manager's PIN), and going over the
    // customer's limit needs someone with "Set credit limits". The limit is checked against what they owe
    // right now: a guard for the till, not a lock (two credit sales at the same second could both pass).
    const creditAmount = round2(payLines.filter((p) => p.method === "credit").reduce((s, p) => s + p.amount, 0));
    let creditNeed = null;
    if (creditAmount > 0) {
      if (!String(customerName || "").trim()) throw createError(400, "A credit sale needs the customer's name");
      if (!normalizePhone(customerPhone)) throw createError(400, "A credit sale needs the customer's phone number");
      const acting = pinCashier?.subject || req.user;
      const key = customerKeyOf({ customerName, customerPhone });
      const [canCredit, position] = await Promise.all([subjectCan(req, acting, "pos-terminal", "credit"), creditPosition(business, key)]);
      const overLimit = position.creditLimit !== null && round2(position.owes + creditAmount) > position.creditLimit + 0.009;
      if (overLimit && !(await subjectCan(req, acting, "pos-credit", "limit"))) {
        creditNeed = { action: "creditLimit", message: `${String(customerName).trim()} would owe KES ${round2(position.owes + creditAmount).toFixed(2)}, over their KES ${position.creditLimit.toFixed(2)} limit — a manager must approve` };
      } else if (!canCredit) {
        creditNeed = { action: "credit", message: "A credit sale needs a manager" };
      }
    }
    // ask for every missing approval before spending any, so none is wasted on a sale that stops later
    if (creditNeed && !hasApprovalToken(req, creditNeed.action)) throw needApproval(creditNeed.action, creditNeed.message);
    const customerPin = cleanCustomerPin(req.body.customerPin); // optional KRA PIN for eTIMS
    const paymentTotal = round2(payLines.reduce((s, p) => s + p.amount, 0));
    const nonCashTotal = round2(payLines.filter((p) => p.method !== "cash").reduce((s, p) => s + p.amount, 0));
    if (paymentTotal < grandTotal) {
      throw createError(400, `Payments (${paymentTotal.toFixed(2)}) are less than the total (${grandTotal.toFixed(2)})`);
    }
    if (nonCashTotal > grandTotal) {
      throw createError(400, "Only cash can be more than the total — M-Pesa, card and credit must not exceed it");
    }
    // Cash lines are stored net of change, so every payment figure is money actually kept.
    const change = round2(paymentTotal - grandTotal);
    let toNet = change;
    for (let i = payLines.length - 1; i >= 0 && toNet > 0; i -= 1) {
      if (payLines[i].method !== "cash") continue;
      const cut = Math.min(payLines[i].amount, toNet);
      payLines[i].amount = round2(payLines[i].amount - cut);
      toNet = round2(toNet - cut);
    }
    const keptPayments = payLines.filter((p) => p.amount > 0);

    // Without the right, a manager's PIN approval (approvalToken, action "override") lets it through once.
    // Spent only once the sale has passed every other check, so a typo in the payments doesn't waste it.
    const approval = overrideAllowed ? null : await consumeApproval(req, "override");
    if (!overrideAllowed && !approval) throw createError(403, "Changing a price needs a manager");
    const creditApproval = creditNeed ? await consumeApproval(req, creditNeed.action, { target: `${String(customerName).trim()} KES ${creditAmount.toFixed(2)}` }) : null;
    if (creditNeed && !creditApproval) throw needApproval(creditNeed.action, creditNeed.message);

    // A reference (M-Pesa code, card auth) can only ever pay for one thing in the whole system.
    for (const p of keptPayments) {
      if (!p.ref) continue;
      await claimPaymentReference({ business, reference: p.ref, sourceModel: "POSSale", sourceId: saleId });
      claimedRefs.push(p.ref);
    }

    const receiptNumber = await nextSequenceNumber(business, "receipt", "RCP");

    // ── One transaction: stock out at average cost, the sale, its books ───────────
    const { sale, touched } = await runInvTransaction(async (txn) => {
      const stamped = await POSSession.updateOne(
        { _id: session, business, status: "open" },
        { $set: { lastSaleAt: new Date() } },
        { session: txn }
      );
      if (!stamped.matchedCount) throw createError(400, "This till session was closed");
      if (stkDocs.length) {
        const took = await POSMpesaRequest.updateMany(
          { _id: { $in: stkDocs.map((r) => r._id) }, business, status: "paid", sale: null },
          { $set: { status: "used", sale: saleId } },
          { session: txn }
        );
        if (took.modifiedCount !== stkDocs.length) throw createError(409, "That M-Pesa payment was just used on another sale");
      }

      const tracked = priced.lines.filter((l) => l.trackStock);
      const stockRows = await postStockEntries(
        tracked.map((l) => ({
          business,
          location: String(location),
          product: l.product,
          type: "sale",
          qty: -l.qty,
          blockExpired: !settings?.allowExpiredSale, // batch-tracked: never sell an expired batch
          serials: l.serials,
          reference: receiptNumber,
          posSale: saleId,
          notes: `POS sale ${receiptNumber}`,
          createdBy: userId,
        })),
        { session: txn }
      );
      const costByProduct = new Map(stockRows.map((e) => [String(e.product), e.unitCost]));
      const serialsByLine = new Map(tracked.map((l, i) => [l, stockRows[i]?.serials || []]));
      const serials2ByLine = new Map(tracked.map((l, i) => [l, stockRows[i]?.serials2 || []])); // dual-SIM: IMEI 2, for the receipt
      // batch-tracked lines: the batches each line was taken from (FEFO), for returns
      const batchesByLine = new Map(tracked.map((l, i) => [l, (stockRows[i]?.batchAllocations || [])
        .map((a) => ({ batchNumber: a.batchNumber, expiryDate: a.expiryDate, qty: a.qty, qtyReturned: 0 }))]));

      const [doc] = await POSSale.create([{
        _id: saleId,
        business,
        location: String(location),
        session: String(session),
        receiptNumber,
        lines: priced.lines.map((l) => ({
          product: l.product,
          productName: l.productName,
          sku: l.sku,
          qty: l.qty,
          unitPrice: l.unitPrice,
          discount: l.discount,
          vatRate: l.vatRate,
          vatAmount: l.vatAmount,
          netAmount: l.netAmount,
          lineTotal: l.lineTotal,
          // the cost the units left the shelf at; a service has no stock, so no cost leaves Inventory for it
          costPrice: l.trackStock ? costByProduct.get(l.product) ?? 0 : 0,
          priceOverridden: l.priceOverridden,
          batches: batchesByLine.get(l) || [],
          ...(serialsByLine.get(l)?.length ? { serials: serialsByLine.get(l) } : {}),
          ...(serials2ByLine.get(l)?.some(Boolean) ? { serials2: serials2ByLine.get(l) } : {}),
          ...(approval && l.priceOverridden ? { approvedBy: approval.userId } : {}),
        })),
        payments: keptPayments,
        subtotal: priced.subtotal,
        totalDiscount: priced.totalDiscount,
        totalVat: priced.totalVat,
        grandTotal,
        pricesIncludeVat,
        amountTendered: paymentTotal,
        change,
        customerName: customerName ? String(customerName).trim() : "",
        customerPhone: customerPhone ? String(customerPhone).trim() : "",
        customerPin,
        ...(userId ? { cashier: userId } : {}),
        ...(builtInAdminLabel(req, pinCashier) ? { cashierName: builtInAdminLabel(req, pinCashier) } : {}),
        ...(pinCashier ? { deviceUser: deviceUserId } : {}),
        ...(approval ? { approvedBy: approval.userId } : {}),
        ...(creditApproval ? { creditApprovedBy: creditApproval.userId } : {}),
        notes: notes ? String(notes).trim() : "",
        status: "completed",
      }], { session: txn });

      const accountIds = await postPosSaleLedger({ businessId: business, sale: doc, userId, session: txn });
      return { sale: doc, touched: accountIds };
    });

    await refreshInvBalances(business, touched);
    if (approval) {
      logAuditEvent({
        req, company: business, actor: { id: userId, name: pinCashier?.name },
        action: "inventory.pos.price_override",
        category: "inventory",
        severity: "important",
        targetType: "POSSale",
        targetId: sale._id,
        targetName: sale.receiptNumber,
        message: `Sale ${sale.receiptNumber}: price change / discount approved by ${approval.name}`,
        metadata: { approvedBy: approval.userId, cashier: userId, deviceUser: deviceUserId, amount: grandTotal },
      });
    }
    await attachPosEtims(sale, { business, kind: "sale" }); // KRA eTIMS after commit; never fails the sale
    res.status(201).json({ success: true, data: fillActor(sale.toObject ? sale.toObject() : sale, SALE_ACTORS) });
  } catch (err) {
    await Promise.all(claimedRefs.map((ref) =>
      releasePaymentReference({ business, reference: ref, sourceModel: "POSSale", sourceId: saleId }).catch(() => {})
    ));
    next(err);
  }
};

export const voidSale = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    // PIN cashier when one is signed in; a manager approval spent by the route (requirePosRight) is on req.
    const pinCashier = await readCashier(req);
    const userId = pinCashier?.userId || currentUserId(req);
    const approval = req.posApprovals?.void || null;
    const voidReason = String(req.body?.voidReason || "").trim();
    if (!voidReason) throw createError(400, "Void reason is required");

    const existing = await POSSale.findOne({ _id: req.params.id, business }).select("status createdAt returnedTotal creditPaid").lean();
    if (!existing) throw createError(404, "Sale not found");
    if (existing.status !== "completed") throw createError(400, "Only completed sales can be voided");
    // Items already taken back have been refunded — voiding as well would pay the customer twice.
    if (Number(existing.returnedTotal || 0) > 0) throw createError(400, "Part of this sale was returned — use Return for the rest instead of voiding");
    // The customer has paid part of the credit: voiding would wipe the debt but leave their payment on the books.
    if (Number(existing.creditPaid || 0) > 0) throw createError(400, "The customer has paid towards this credit sale — void their payment first, or use Return");
    // QuickBooks/Xero rule: reverse in the sale's own period while it is open, otherwise today.
    const reversalDate = await resolveVoidDate({ businessId: business, originalDate: existing.createdAt });

    const { sale, touched } = await runInvTransaction(async (txn) => {
      // Claim the sale first — a second click finds it already voided and stops here.
      const doc = await POSSale.findOneAndUpdate(
        { _id: req.params.id, business, status: "completed", returnedTotal: { $in: [0, null] }, creditPaid: { $in: [0, null] } },
        { $set: { status: "voided", voidedBy: userId || null, voidedAt: new Date(), voidReason, voidApprovedBy: approval?.userId || null, ...(builtInAdminLabel(req, pinCashier) ? { voidedByName: builtInAdminLabel(req, pinCashier) } : {}) } },
        { new: true, session: txn }
      );
      if (!doc) throw createError(400, "This sale has already been voided");
      // M-Pesa prompts this sale used: the money is still received, so it goes back to the till's unclaimed payments
      await POSMpesaRequest.updateMany({ business, sale: doc._id, status: "used" }, { $set: { status: "paid", sale: null } }, { session: txn });

      // Put back exactly what the sale took, at the cost it left at.
      const taken = await InvStockEntry.find({ business, posSale: doc._id, type: "sale" }).session(txn).lean();
      await postStockEntries(
        taken.map((e) => ({
          business,
          location: String(e.location),
          product: String(e.product),
          type: "return",
          qty: Math.abs(e.qty),
          unitCost: e.unitCost,
          costMode: "in",
          batches: e.batchAllocations || [], // back into the batches it was sold from
          serials: e.serials || [], // and the very units sold
          reference: doc.receiptNumber,
          posSale: doc._id,
          notes: `Void of sale ${doc.receiptNumber}: ${voidReason}`,
          createdBy: userId,
        })),
        { session: txn }
      );

      const accountIds = await reversePosSaleLedger({ businessId: business, sale: doc, userId, session: txn, reversalDate });
      return { sale: doc, touched: accountIds };
    });

    await Promise.all(
      sale.payments.filter((p) => p.ref).map((p) =>
        releasePaymentReference({ business, reference: p.ref, sourceModel: "POSSale", sourceId: sale._id }).catch(() => {})
      )
    );
    await refreshInvBalances(business, touched);

    logAuditEvent({
      req, company: business, actor: { id: userId, name: pinCashier?.name },
      action: "inventory.pos.void_sale",
      category: "inventory",
      severity: "critical",
      targetType: "POSSale",
      targetId: sale._id,
      targetName: sale.receiptNumber,
      message: `Voided POS sale ${sale.receiptNumber}: ${sale.voidReason}${approval ? ` (approved by ${approval.name})` : ""}`,
      metadata: { amount: sale.grandTotal, reason: sale.voidReason, approvedBy: approval?.userId || null, deviceUser: pinCashier ? currentUserId(req) : null },
    });

    await attachPosEtims(sale, { business, kind: "void" }); // KRA credit note for the void; never fails it
    res.json({ success: true, data: sale });
  } catch (err) {
    next(err);
  }
};

// Sales summary per session or date range — used by session close report
export const salesSummary = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    // aggregate() does not cast $match values the way find() does: ids must be real ObjectIds or nothing matches
    // (the summary showed 0 sales / KES 0.00 for every day).
    const filter = { business: new mongoose.Types.ObjectId(String(business)), status: "completed" };

    if (req.query.session && mongoose.Types.ObjectId.isValid(String(req.query.session))) {
      filter.session = new mongoose.Types.ObjectId(String(req.query.session));
    }
    if (req.query.location && mongoose.Types.ObjectId.isValid(String(req.query.location))) {
      filter.location = new mongoose.Types.ObjectId(String(req.query.location));
    }
    const dayRange = dayRangeFilter(req.query);
    if (dayRange) filter.createdAt = dayRange;

    // refunds given in the same place and dates (by when the goods came back, not when they were sold)
    const { status: _st, ...returnFilter } = filter;
    const [[summary], paymentBreakdown, [refunds]] = await Promise.all([
      POSSale.aggregate([
        { $match: filter },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            subtotal: { $sum: "$subtotal" },
            totalDiscount: { $sum: "$totalDiscount" },
            totalVat: { $sum: "$totalVat" },
            grandTotal: { $sum: "$grandTotal" },
          },
        },
      ]),
      POSSale.aggregate([
        { $match: filter },
        { $unwind: "$payments" },
        { $group: { _id: "$payments.method", total: { $sum: "$payments.amount" } } },
      ]),
      POSReturn.aggregate([
        { $match: returnFilter },
        { $group: { _id: null, count: { $sum: 1 }, total: { $sum: "$totalRefund" }, vat: { $sum: "$totalVat" } } },
      ]),
    ]);

    res.json({
      success: true,
      data: {
        count: summary?.count ?? 0,
        subtotal: round2(summary?.subtotal ?? 0),
        totalDiscount: round2(summary?.totalDiscount ?? 0),
        totalVat: round2(summary?.totalVat ?? 0),
        grandTotal: round2(summary?.grandTotal ?? 0),
        byPaymentMethod: Object.fromEntries(paymentBreakdown.map((r) => [r._id, round2(r.total)])),
        refundCount: refunds?.count ?? 0,
        refunds: round2(refunds?.total ?? 0),
        refundVat: round2(refunds?.vat ?? 0),
        netTakings: round2((summary?.grandTotal ?? 0) - (refunds?.total ?? 0)),
      },
    });
  } catch (err) {
    next(err);
  }
};
