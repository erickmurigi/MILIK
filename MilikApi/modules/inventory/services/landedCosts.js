import mongoose from "mongoose";
import ChartOfAccount from "../../../models/ChartOfAccount.js";
import InvProduct from "../models/InvProduct.js";
import InvStockLevel from "../models/InvStockLevel.js";
import InvSupplier from "../models/InvSupplier.js";
import InvCostType from "../models/InvCostType.js";
import { createError } from "../../../utils/error.js";
import { postEntries } from "../../../services/ledgerPostingService.js";
import { resolveInvAccount, resolveSupplierApAccount, reverseInvJournals } from "./inventoryAccountingService.js";

// ─── Extra costs on a delivery ("landed costs") ──────────────────────────────────────────────
// Transport, clearing, duty, loading — what it cost to get a delivery onto the shelf. IAS 2 (and Sage,
// Odoo, Cin7) put these into the cost of the stock, not into expenses, so profit per item is right.
//
// Each cost is spread over the receipt's lines (by value, or by quantity), then per product:
//   share for units still on hand  → raises the product's average cost   (Dr 1300 Inventory)
//   share for units already sold   → cost of sales                       (Dr 5000 COGS)
//   claimable VAT on the charge    → kept out of cost                    (Dr 1290 VAT Input)
//   whoever charged it             → the PO's supplier, another supplier (transporter, clearing agent)
//                                    — both onto their payable, so it shows on what you owe them —
//                                    or a cashbook when it was paid on the spot           (Cr)
// Removing a cost reverses its journal and takes its share back off the average cost; whatever can't
// come off (the stock has since been sold) moves to cost of sales, so the books always equal the
// stock valuation (on hand × average cost).

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const roundCost = (n) => Math.round(Number(n) * 10000) / 10000;
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));

const onHandTotals = async (business, productIds, session) => {
  const rows = await InvStockLevel.aggregate([
    { $match: { business: new mongoose.Types.ObjectId(String(business)), product: { $in: productIds.map((id) => new mongoose.Types.ObjectId(String(id))) } } },
    { $group: { _id: "$product", qty: { $sum: "$qty" } } },
  ]).session(session);
  return new Map(rows.map((r) => [String(r._id), Math.max(0, Number(r.qty) || 0)]));
};

/** Cleans and checks the costs a request sends. Returns plain objects ready to apply. */
export const cleanExtraCosts = async (business, raw = []) => {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const c of list) {
    // a cost type from Setup → Extra Cost Types names the row (its name is kept on the delivery)
    let costType = null;
    if (isId(c?.costType)) {
      costType = await InvCostType.findOne({ _id: String(c.costType), business }).select("_id name").lean();
      if (!costType) throw createError(404, "That extra cost type was not found");
    }
    const description = String(c?.description || costType?.name || "").trim();
    const amount = round2(Number(c?.amount));
    // VAT: from a rate (the VAT tick on the form), or an amount typed in (older clients)
    const hasRate = c?.vatRate !== undefined && c?.vatRate !== null && c?.vatRate !== "";
    const vatRate = hasRate ? Number(c.vatRate) : 0;
    if (hasRate && !(vatRate >= 0 && vatRate <= 100)) throw createError(400, `The VAT % on ${description || "an extra cost"} must be between 0 and 100`);
    const vatAmount = hasRate ? round2((amount * vatRate) / 100) : round2(Number(c?.vatAmount || 0));
    if (!description && !(amount > 0)) continue; // an empty row on the form
    if (!description) throw createError(400, "Say what each extra cost is for (e.g. Transport)");
    if (!(amount > 0)) throw createError(400, `Enter the amount for ${description}`);
    if (!(vatAmount >= 0)) throw createError(400, `The VAT on ${description} can't be negative`);
    const payTo = ["supplier", "other", "paid"].includes(c?.payTo) ? c.payTo : "supplier";
    const cost = {
      costType: costType?._id || null, description, amount, vatRate, vatAmount, payTo,
      spreadBy: c?.spreadBy === "qty" ? "qty" : "value",
      reference: String(c?.reference || "").trim(),
      party: null, cashbookAccountId: null,
    };
    if (payTo === "other") {
      if (!isId(c?.party)) throw createError(400, `Choose who charged ${description}`);
      const party = await InvSupplier.findOne({ _id: String(c.party), business }).select("_id").lean();
      if (!party) throw createError(404, `The supplier for ${description} was not found`);
      cost.party = party._id;
    }
    if (payTo === "paid") {
      if (!isId(c?.cashbookAccountId)) throw createError(400, `Choose the cash or bank account ${description} was paid from`);
      const acc = await ChartOfAccount.findOne({ _id: String(c.cashbookAccountId), business }).select("_id type").lean();
      if (!acc) throw createError(404, `The account ${description} was paid from was not found`);
      if (acc.type !== "asset") throw createError(400, `${description} must be paid from a cash or bank account`);
      cost.cashbookAccountId = acc._id;
    }
    out.push(cost);
  }
  return out;
};

/** Splits `amount` over the receipt lines by value (qty × cost) or quantity; the last line takes the rounding. */
const spread = (lines, amount, spreadBy) => {
  const weightOf = (l) => (spreadBy === "qty" ? Number(l.qty) : Number(l.qty) * Number(l.unitCost));
  let weights = lines.map(weightOf);
  if (!weights.some((w) => w > 0)) weights = lines.map((l) => Number(l.qty)); // free goods: by quantity
  const total = weights.reduce((s, w) => s + w, 0);
  if (!(total > 0)) throw createError(400, "This delivery has nothing to spread the cost over");
  let left = round2(amount);
  return lines.map((l, i) => {
    const share = i === lines.length - 1 ? left : round2((amount * weights[i]) / total);
    left = round2(left - share);
    return { line: l, share };
  });
};

const payeeAccount = async (business, order, cost, session) => {
  if (cost.payTo === "paid") return ChartOfAccount.findOne({ _id: cost.cashbookAccountId, business }).session(session).lean();
  return resolveSupplierApAccount(business, String(cost.payTo === "other" ? cost.party : order.supplier));
};

/**
 * Applies cleaned costs to one receipt, inside the caller's transaction (the stock must already be in).
 * Pushes them onto receipt.extraCosts (the caller saves the order). Returns touched account ids.
 */
export const applyExtraCosts = async ({ business, order, receipt, costs, userId, session }) => {
  if (!costs.length) return [];
  if (receipt.status !== "active") throw createError(400, "This delivery was cancelled");
  const lines = receipt.lines.filter((l) => Number(l.qty) > 0);
  const productIds = [...new Set(lines.map((l) => String(l.product)))];
  const products = await InvProduct.find({ _id: { $in: productIds }, business }).select("name costPrice").session(session);
  const productById = new Map(products.map((p) => [String(p._id), p]));
  const onHand = await onHandTotals(business, productIds, session);
  const avg = new Map(products.map((p) => [String(p._id), Number(p.costPrice) || 0]));
  const held = new Map(productIds.map((id) => [id, onHand.get(id) ?? 0]));

  const [inventoryAcc, cogsAcc, vatAcc] = await Promise.all([
    resolveInvAccount(business, "1300"),
    resolveInvAccount(business, "5000"),
    resolveInvAccount(business, "1290"),
  ]);
  const touched = new Set([String(inventoryAcc._id), String(cogsAcc._id), String(vatAcc._id)]);
  const date = new Date();

  for (const cost of costs) {
    const room = new Map(held); // units on hand each line of this delivery can still claim
    const allocations = spread(lines, cost.amount, cost.spreadBy).map(({ line, share }) => {
      const pid = String(line.product);
      const units = held.get(pid) ?? 0;
      // the delivery's units still on hand (anywhere) carry the cost; the rest were sold already
      const free = room.get(pid) ?? 0;
      const covered = Math.min(free, Number(line.qty));
      room.set(pid, free - covered);
      const toStock = units > 0 ? round2(share * (covered / Number(line.qty))) : 0;
      if (toStock > 0) avg.set(pid, roundCost(avg.get(pid) + toStock / units));
      return { lineRef: line._id, product: line.product, amount: share, toStock, toCostOfSales: round2(share - toStock) };
    });
    const sub = receipt.extraCosts.create({ ...cost, allocations, status: "active", addedAt: date, addedBy: userId || null });
    receipt.extraCosts.push(sub);

    const payee = await payeeAccount(business, order, cost, session);
    if (!payee) throw createError(404, `The account to credit for ${cost.description} was not found`);
    touched.add(String(payee._id));
    const stock = round2(allocations.reduce((s, a) => s + a.toStock, 0));
    const sold = round2(allocations.reduce((s, a) => s + a.toCostOfSales, 0));
    const base = {
      business,
      sourceTransactionType: "inv_landed_cost",
      sourceTransactionId: String(sub._id),
      transactionDate: date,
      statementPeriodStart: date,
      statementPeriodEnd: date,
      journalGroupId: new mongoose.Types.ObjectId(),
      category: "POS_PURCHASE",
      createdBy: userId,
      allowUnscoped: true,
    };
    const note = `${cost.description} on PO ${order.poNumber}${cost.reference ? ` (${cost.reference})` : ""}`;
    const entries = [];
    if (stock > 0) entries.push({ ...base, accountId: inventoryAcc._id, direction: "debit", amount: stock, notes: `${note} — added to stock cost` });
    if (sold > 0) entries.push({ ...base, accountId: cogsAcc._id, direction: "debit", amount: sold, notes: `${note} — share of goods already sold` });
    if (cost.vatAmount > 0) entries.push({ ...base, accountId: vatAcc._id, direction: "debit", amount: cost.vatAmount, notes: `${note} — VAT to claim` });
    entries.push({
      ...base, accountId: payee._id, direction: "credit", amount: round2(cost.amount + cost.vatAmount),
      notes: cost.payTo === "paid" ? `${note} — paid from ${payee.name || "cashbook"}` : `${note} — payable`,
    });
    await postEntries(entries, { session });
  }

  for (const p of products) {
    const next = avg.get(String(p._id));
    if (next !== (Number(p.costPrice) || 0)) await InvProduct.updateOne({ _id: p._id }, { $set: { costPrice: next } }, { session });
  }
  return [...touched];
};

/**
 * Removes active extra costs from a receipt (one, or all when costId is null), inside the caller's
 * transaction. Reverses each journal and takes the stock share back off the average cost; a share the
 * stock on hand can no longer carry moves to cost of sales. Returns touched account ids.
 */
export const removeExtraCosts = async ({ business, order, receipt, costId = null, userId, session, reason = "" }) => {
  const targets = (receipt.extraCosts || []).filter((c) => c.status === "active" && (!costId || String(c._id) === String(costId)));
  if (!targets.length) return [];
  const touched = new Set(await reverseInvJournals({
    businessId: business, type: "inv_landed_cost", sourceIds: targets.map((c) => String(c._id)), userId, session,
    reason: reason || `Extra cost removed — PO ${order.poNumber}`,
  }));

  const productIds = [...new Set(targets.flatMap((c) => c.allocations.map((a) => String(a.product))))];
  const products = await InvProduct.find({ _id: { $in: productIds }, business }).select("name costPrice").session(session);
  const onHand = await onHandTotals(business, productIds, session);
  const [inventoryAcc, cogsAcc] = await Promise.all([resolveInvAccount(business, "1300"), resolveInvAccount(business, "5000")]);
  let leftover = 0;
  for (const p of products) {
    const pid = String(p._id);
    const off = round2(targets.reduce((s, c) => s + c.allocations.filter((a) => String(a.product) === pid).reduce((x, a) => x + Number(a.toStock || 0), 0), 0));
    if (!(off > 0)) continue;
    const units = onHand.get(pid) ?? 0;
    const cost = Number(p.costPrice) || 0;
    const canTake = round2(units * cost);
    const taken = Math.min(off, canTake);
    if (units > 0 && taken > 0) await InvProduct.updateOne({ _id: p._id }, { $set: { costPrice: roundCost(Math.max(0, cost - taken / units)) } }, { session });
    leftover = round2(leftover + off - taken);
  }
  if (leftover > 0) {
    // the stock that carried this cost has gone — what the reversal took out of Inventory belongs to cost of sales
    const date = new Date();
    const base = {
      business, sourceTransactionType: "inv_landed_cost", sourceTransactionId: String(receipt._id),
      transactionDate: date, statementPeriodStart: date, statementPeriodEnd: date,
      journalGroupId: new mongoose.Types.ObjectId(), category: "POS_PURCHASE", createdBy: userId, allowUnscoped: true,
    };
    const note = `Extra cost removed on PO ${order.poNumber} — stock already sold`;
    await postEntries([
      { ...base, accountId: inventoryAcc._id, direction: "debit", amount: leftover, notes: note },
      { ...base, accountId: cogsAcc._id, direction: "credit", amount: leftover, notes: note },
    ], { session });
    touched.add(String(inventoryAcc._id)); touched.add(String(cogsAcc._id));
  }

  const now = new Date();
  for (const c of targets) { c.status = "removed"; c.removedAt = now; c.removedBy = userId || null; }
  return [...touched];
};
