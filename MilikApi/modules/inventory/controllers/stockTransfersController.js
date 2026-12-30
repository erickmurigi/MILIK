import mongoose from "mongoose";
import InvStockTransfer from "../models/InvStockTransfer.js";
import { assertOwnedRefs } from "../services/ownership.js";
import { createError } from "../../../utils/error.js";
import {
  resolveActiveBusinessId,
  currentUserId,
  escapeRegex,
  dayRangeFilter,
} from "../services/inventoryScope.js";
import { postStockEntries, runInvTransaction } from "../services/stockLedger.js";
import { cleanSerials } from "../services/stockSerials.js";
import { pickFromAllocations } from "../services/stockBatches.js";
import { nextSequenceNumber } from "../../../utils/sequenceService.js";

const populateTransfer = (q) =>
  q
    .populate("fromLocation", "name type")
    .populate("toLocation", "name type")
    .populate("lines.product", "name sku unitOfMeasure trackBatches serialized")
    .populate("dispatchedBy", "name username surname otherNames")
    .populate("receivedBy", "name username surname otherNames")
    .populate("createdBy", "name username surname otherNames");

export const listTransfers = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const filter = { business };

    if (req.query.status) filter.status = String(req.query.status).trim();
    if (req.query.fromLocation && mongoose.Types.ObjectId.isValid(String(req.query.fromLocation))) {
      filter.fromLocation = String(req.query.fromLocation);
    }
    if (req.query.toLocation && mongoose.Types.ObjectId.isValid(String(req.query.toLocation))) {
      filter.toLocation = String(req.query.toLocation);
    }
    if (req.query.search) {
      filter.transferNumber = new RegExp(escapeRegex(String(req.query.search).trim()), "i");
    }
    const dayRange = dayRangeFilter({ from: req.query.from, to: req.query.to });
    if (dayRange) filter.createdAt = dayRange;

    const limit = Math.min(Math.max(Number(req.query.limit || 30), 1), 1000);
    const page = Math.max(Number(req.query.page || 1), 1);
    const skip = (page - 1) * limit;

    // toolbar figures over the whole filter: drafts waiting to go, and stock still on the road
    const aggMatch = { ...filter, business: new mongoose.Types.ObjectId(String(business)) };
    for (const k of ["fromLocation", "toLocation"]) if (typeof aggMatch[k] === "string") aggMatch[k] = new mongoose.Types.ObjectId(aggMatch[k]);

    const [transfers, total, [agg]] = await Promise.all([
      populateTransfer(InvStockTransfer.find(filter))
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      InvStockTransfer.countDocuments(filter),
      InvStockTransfer.aggregate([
        { $match: aggMatch },
        { $group: {
          _id: null,
          draft: { $sum: { $cond: [{ $eq: ["$status", "draft"] }, 1, 0] } },
          inTransit: { $sum: { $cond: [{ $in: ["$status", ["in_transit", "partially_received"]] }, 1, 0] } },
        } },
      ]),
    ]);
    const summary = { draft: agg?.draft || 0, inTransit: agg?.inTransit || 0 };

    res.json({ success: true, data: transfers, total, page, pages: Math.max(1, Math.ceil(total / limit)), summary });
  } catch (err) {
    next(err);
  }
};

export const getTransfer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const transfer = await populateTransfer(
      InvStockTransfer.findOne({ _id: req.params.id, business })
    ).lean();
    if (!transfer) throw createError(404, "Transfer not found");
    res.json({ success: true, data: transfer });
  } catch (err) {
    next(err);
  }
};

export const createTransfer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { fromLocation, toLocation, lines = [], notes } = req.body;

    if (!fromLocation || !mongoose.Types.ObjectId.isValid(String(fromLocation))) {
      throw createError(400, "Valid fromLocation is required");
    }
    if (!toLocation || !mongoose.Types.ObjectId.isValid(String(toLocation))) {
      throw createError(400, "Valid toLocation is required");
    }
    if (String(fromLocation) === String(toLocation)) {
      throw createError(400, "Source and destination location cannot be the same");
    }
    if (!Array.isArray(lines) || !lines.length) throw createError(400, "At least one line is required");

    const seenProducts = new Set();
    for (const line of lines) {
      if (!line.product || !mongoose.Types.ObjectId.isValid(String(line.product))) {
        throw createError(400, "Each line must have a valid product");
      }
      if (seenProducts.has(String(line.product))) throw createError(400, "Duplicate products in lines — combine quantities instead");
      seenProducts.add(String(line.product));
      if (!line.qtyDispatched || Number(line.qtyDispatched) <= 0) {
        throw createError(400, "Each line qtyDispatched must be positive");
      }
    }

    await assertOwnedRefs(business, { locations: [fromLocation, toLocation], products: lines.map((l) => l.product) });

    const transferNumber = await nextSequenceNumber(business, "transfer", "TRF");

    const transfer = await InvStockTransfer.create({
      business,
      transferNumber,
      fromLocation: String(fromLocation),
      toLocation: String(toLocation),
      lines: lines.map((l) => ({
        product: String(l.product),
        qtyDispatched: Number(l.qtyDispatched),
        qtyReceived: 0,
        unitCost: 0, // set to the average cost at dispatch
        notes: l.notes ? String(l.notes).trim() : "",
        ...serialsField(l.serials),
      })),
      notes: notes ? String(notes).trim() : "",
      status: "draft",
      createdBy: userId,
      updatedBy: userId,
    });

    res.status(201).json({ success: true, data: transfer });
  } catch (err) {
    next(err);
  }
};

export const updateTransfer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const transfer = await InvStockTransfer.findOne({ _id: req.params.id, business });
    if (!transfer) throw createError(404, "Transfer not found");
    if (transfer.status !== "draft") throw createError(400, "Only draft transfers can be edited");

    // Same rules as create: own locations and products, two different locations, positive, unique lines.
    const nextFrom = req.body.fromLocation ? String(req.body.fromLocation) : String(transfer.fromLocation);
    const nextTo = req.body.toLocation ? String(req.body.toLocation) : String(transfer.toLocation);
    if (nextFrom === nextTo) throw createError(400, "Source and destination location cannot be the same");
    const nextLines = Array.isArray(req.body.lines) ? req.body.lines : null;
    if (nextLines) {
      if (!nextLines.length) throw createError(400, "At least one line is required");
      const seen = new Set();
      for (const l of nextLines) {
        if (!l.product || !mongoose.Types.ObjectId.isValid(String(l.product))) throw createError(400, "Each line must have a valid product");
        if (seen.has(String(l.product))) throw createError(400, "Duplicate products in lines — combine quantities instead");
        seen.add(String(l.product));
        if (!(Number(l.qtyDispatched) > 0)) throw createError(400, "Each line qtyDispatched must be positive");
      }
    }
    await assertOwnedRefs(business, { locations: [nextFrom, nextTo], products: (nextLines || []).map((l) => l.product) });
    transfer.fromLocation = nextFrom;
    transfer.toLocation = nextTo;
    if (req.body.notes !== undefined) transfer.notes = String(req.body.notes).trim();
    if (nextLines) {
      transfer.lines = nextLines.map((l) => ({
        product: String(l.product),
        qtyDispatched: Number(l.qtyDispatched),
        qtyReceived: 0,
        unitCost: 0,
        notes: l.notes ? String(l.notes).trim() : "",
        ...serialsField(l.serials),
      }));
    }
    transfer.updatedBy = userId;
    await transfer.save();

    res.json({ success: true, data: transfer });
  } catch (err) {
    next(err);
  }
};

// Dispatch: take the stock out of the sending location and mark the transfer in transit — one
// transaction, so a double click or two people dispatching can't take the stock out twice, and a
// shortfall on any line stops the whole dispatch. Each line leaves at the product's average cost.
// serial-tracked lines carry the units being sent (picked on the draft; checked at dispatch)
const serialsField = (list) => {
  const serials = cleanSerials(list);
  return serials.length ? { serials } : {};
};

export const dispatchTransfer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);

    const transfer = await runInvTransaction(async (txn) => {
      const transfer = await InvStockTransfer.findOne({ _id: req.params.id, business }).session(txn);
      if (!transfer) throw createError(404, "Transfer not found");
      if (transfer.status !== "draft") throw createError(400, "Only draft transfers can be dispatched");
      if (!transfer.lines.length) throw createError(400, "This transfer has no lines");

      const out = await postStockEntries(
        transfer.lines.map((line) => ({
          business,
          location: String(transfer.fromLocation),
          product: String(line.product),
          type: "transfer_out",
          qty: -Number(line.qtyDispatched),
          serials: line.serials || [],
          reference: transfer.transferNumber,
          stockTransfer: transfer._id,
          notes: `Transfer out — ${transfer.transferNumber}`,
          createdBy: userId,
        })),
        { session: txn }
      );
      // The receiving side brings the stock in at the cost it left at.
      // ...and, for batch-tracked products, into the same batches (taken FEFO here).
      transfer.lines.forEach((line, i) => {
        line.unitCost = out[i].unitCost;
        line.batches = (out[i].batchAllocations || []).map((a) => ({ batchNumber: a.batchNumber, expiryDate: a.expiryDate, qty: a.qty, qtyReceived: 0 }));
      });

      transfer.status = "in_transit";
      transfer.dispatchedAt = new Date();
      transfer.dispatchedBy = userId;
      transfer.updatedBy = userId;
      await transfer.save({ session: txn });
      return transfer;
    });

    res.json({ success: true, data: transfer });
  } catch (err) {
    next(err);
  }
};

// Receive: add to the receiving location; supports partial receipt.
export const receiveTransfer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const receivedLines = req.body.lines; // [{ lineId, qtyReceived, serials? }]
    if (!Array.isArray(receivedLines) || !receivedLines.length) {
      throw createError(400, "Provide lines with quantities received");
    }

    const transfer = await runInvTransaction(async (txn) => {
      const transfer = await InvStockTransfer.findOne({ _id: req.params.id, business }).session(txn);
      if (!transfer) throw createError(404, "Transfer not found");
      if (!["in_transit", "partially_received"].includes(transfer.status)) {
        throw createError(400, "Transfer is not in transit");
      }

      const work = [];
      for (const recv of receivedLines) {
        const line = transfer.lines.id(recv.lineId);
        if (!line) throw createError(400, `Line ${recv.lineId} not found on this transfer`);
        const pending = Number(line.qtyDispatched) - Number(line.qtyReceived);
        const qty = Math.min(Number(recv.qtyReceived || 0), pending);
        if (qty > 0) work.push({ line, qty, wanted: cleanSerials(recv.serials) });
      }
      if (!work.length) throw createError(400, "Nothing to receive - enter a quantity above zero for at least one line");

      for (const w of work) {
        const picks = pickFromAllocations(w.line.batches, w.qty, { used: (a) => a.qtyReceived });
        for (const p of picks) if (p.index >= 0) w.line.batches[p.index].qtyReceived = Number(w.line.batches[p.index].qtyReceived || 0) + p.qty;
        w.batches = picks;
        // serial-tracked: which units arrived (the next ones on the list when not named)
        if (w.line.serials?.length) {
          const got = new Set(w.line.serialsReceived || []);
          const left = w.line.serials.filter((x) => !got.has(x));
          const pick = w.wanted.length ? w.wanted : left.slice(0, w.qty);
          const bad = pick.find((x) => !left.includes(x));
          if (bad) throw createError(400, `${bad} is not on this transfer (or has already arrived)`);
          if (pick.length !== w.qty) throw createError(400, `Pick ${w.qty} serial number${w.qty === 1 ? "" : "s"} for this line`);
          w.line.serialsReceived = [...(w.line.serialsReceived || []), ...pick];
          w.serials = pick;
        }
      }
      await postStockEntries(
        work.map(({ line, qty, batches, serials }) => ({
          business,
          location: String(transfer.toLocation),
          product: String(line.product),
          type: "transfer_in",
          qty,
          unitCost: Number(line.unitCost || 0),
          batches,
          serials: serials || [],
          reference: transfer.transferNumber,
          stockTransfer: transfer._id,
          notes: `Transfer in — ${transfer.transferNumber}`,
          createdBy: userId,
        })),
        { session: txn }
      );

      work.forEach(({ line, qty }) => { line.qtyReceived = Number(line.qtyReceived) + qty; });
      const allReceived = transfer.lines.every((l) => Number(l.qtyReceived) >= Number(l.qtyDispatched));
      transfer.status = allReceived ? "received" : "partially_received";
      if (allReceived) {
        transfer.receivedAt = new Date();
        transfer.receivedBy = userId;
      }
      transfer.updatedBy = userId;
      await transfer.save({ session: txn });
      return transfer;
    });

    res.json({ success: true, data: transfer });
  } catch (err) {
    next(err);
  }
};

// Cancel: anything dispatched but not yet received goes back to the sending location.
export const cancelTransfer = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);

    const transfer = await runInvTransaction(async (txn) => {
      const transfer = await InvStockTransfer.findOne({ _id: req.params.id, business }).session(txn);
      if (!transfer) throw createError(404, "Transfer not found");
      if (!["draft", "in_transit", "partially_received"].includes(transfer.status)) {
        throw createError(400, "Cannot cancel a fully received transfer");
      }

      if (transfer.status !== "draft") {
        const back = transfer.lines
          .map((line) => ({ line, unreceived: Number(line.qtyDispatched) - Number(line.qtyReceived) }))
          .filter(({ unreceived }) => unreceived > 0);
        await postStockEntries(
          back.map(({ line, unreceived }) => ({
            business,
            location: String(transfer.fromLocation),
            product: String(line.product),
            type: "transfer_in",
            qty: unreceived,
            unitCost: Number(line.unitCost || 0),
            // batch-tracked: back into the batches it left from
            batches: pickFromAllocations(line.batches, unreceived, { used: (a) => a.qtyReceived }),
            serials: (line.serials || []).filter((x) => !(line.serialsReceived || []).includes(x)),
            reference: transfer.transferNumber,
            stockTransfer: transfer._id,
            notes: `Transfer cancelled — returned: ${transfer.transferNumber}`,
            createdBy: userId,
          })),
          { session: txn }
        );
      }

      transfer.status = "cancelled";
      transfer.updatedBy = userId;
      await transfer.save({ session: txn });
      return transfer;
    });

    res.json({ success: true, data: transfer });
  } catch (err) {
    next(err);
  }
};
