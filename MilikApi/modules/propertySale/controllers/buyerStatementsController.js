import mongoose from "mongoose";
import { createError } from "../../../utils/error.js";
import SaleBuyerStatement from "../models/SaleBuyerStatement.js";
import SaleBuyerStatementLine from "../models/SaleBuyerStatementLine.js";
import SaleDeal from "../models/SaleDeal.js";
import { currentUserId, generateSequentialNumber, resolveActiveBusinessId } from "../services/businessScope.js";
import { generateBuyerStatementData } from "../services/buyerStatementService.js";
import { advocateProjectFilter } from "../middleware/advocateScope.js";
import { agentFilter } from "../middleware/agentScope.js";
import { enforceDifferentApprover } from "../../../utils/approvalControls.js";

const populateStatement = (query) =>
  query.populate("buyer", "fullName buyerNumber phone email").populate("deal", "dealNumber agreedPrice status");

// Which deals the caller may see statements for: an advocate only their assigned projects' deals, an
// own-records-only sales agent only their own deals; {} for everyone else.
const dealScope = async (req, business) => ({
  ...(req.saleAdvocateId ? await advocateProjectFilter(req, business, "listing") : {}),
  ...agentFilter(req),
});
const isScoped = (req) => Boolean(req.saleAdvocateId || req.saleAgentId);
// Loads a statement only if its deal is within the caller's scope — out-of-scope reads as not found.
const findScopedStatement = async (req, business, id, { lean = false } = {}) => {
  const query = SaleBuyerStatement.findOne({ _id: id, business });
  const statement = lean ? await populateStatement(query).lean() : await query;
  if (!statement || !isScoped(req)) return statement;
  const ownDeal = await SaleDeal.exists({ _id: statement.deal?._id || statement.deal, business, ...(await dealScope(req, business)) });
  return ownDeal ? statement : null;
};

// Builds (or, for an existing draft, rebuilds) the header + line rows for one deal/period. Freely
// re-callable while draft; blocked once approved (the model's own pre-update/delete guards enforce
// this; this function additionally checks status up front for a clearer error message). Mirrors
// ownerStatementsController.createDraftStatement, scoped to one deal instead of one owner/project.
export const createDraftStatement = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const { deal: dealId, periodStart, periodEnd } = req.body || {};

    if (!mongoose.isValidObjectId(String(dealId))) return next(createError(400, "Deal is required"));
    const deal = await SaleDeal.findOne({ _id: dealId, business, ...(await dealScope(req, business)) }).select("buyer").lean();
    if (!deal) return next(createError(404, "Deal not found"));

    if (!periodStart || !periodEnd) return next(createError(400, "periodStart and periodEnd are required"));
    const start = new Date(periodStart);
    const end = new Date(periodEnd);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
      return next(createError(400, "Invalid period range"));
    }
    // A bare "To" date parses to midnight at the START of that day — without this, a payment recorded
    // later that same calendar day falls after the cutoff and silently drops off the statement.
    end.setHours(23, 59, 59, 999);

    const existing = await SaleBuyerStatement.findOne({ business, deal: dealId, periodStart: start, periodEnd: end, version: 1 });
    if (existing && existing.status === "approved") {
      return next(createError(409, "This period already has an approved statement — create a new period or a later version (not yet supported) instead"));
    }

    // Overlap guard, per deal — a new period must start strictly after the latest approved
    // statement's end, same cutoff enforcement as the owner-statement side.
    const latestApproved = await SaleBuyerStatement.findOne({ business, deal: dealId, status: "approved" })
      .sort({ periodEnd: -1 }).select("periodEnd statementNumber").lean();
    if (latestApproved && start <= latestApproved.periodEnd) {
      return next(createError(400, `This period overlaps the already-approved statement ${latestApproved.statementNumber} (through ${latestApproved.periodEnd.toISOString().slice(0, 10)}) — pick a start date after that.`));
    }

    // Only one unapproved draft per deal is kept at a time — regenerating for a different range
    // replaces whatever draft was previously being explored instead of leaving it behind as clutter.
    if (!existing) {
      const staleDrafts = await SaleBuyerStatement.find({ business, deal: dealId, status: "draft" }).select("_id").lean();
      if (staleDrafts.length) {
        const staleIds = staleDrafts.map((d) => d._id);
        await SaleBuyerStatementLine.deleteMany({ statement: { $in: staleIds } });
        await SaleBuyerStatement.deleteMany({ _id: { $in: staleIds } });
      }
    }

    const { lines, totals } = await generateBuyerStatementData({ businessId: business, dealId, periodStart: start, periodEnd: end });

    let statement = existing;
    if (statement) {
      await SaleBuyerStatementLine.deleteMany({ statement: statement._id });
      statement.set({ ...totals, entryCount: lines.length, generatedAt: new Date() });
      await statement.save();
    } else {
      const statementNumber = await generateSequentialNumber(SaleBuyerStatement, business, "BSTMT");
      statement = await SaleBuyerStatement.create({
        business, deal: dealId, buyer: deal.buyer, periodStart: start, periodEnd: end,
        statementNumber, status: "draft", ...totals, entryCount: lines.length, createdBy: userId,
      });
    }

    if (lines.length) {
      await SaleBuyerStatementLine.insertMany(
        lines.map((l) => ({ ...l, statement: statement._id, business, buyer: deal.buyer, deal: dealId }))
      );
    }

    const populated = await populateStatement(SaleBuyerStatement.findById(statement._id)).lean();
    res.status(existing ? 200 : 201).json(populated);
  } catch (err) {
    next(err);
  }
};

export const getStatement = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const statement = await findScopedStatement(req, business, req.params.id, { lean: true });
    if (!statement) return next(createError(404, "Statement not found"));
    const lines = await SaleBuyerStatementLine.find({ statement: statement._id }).sort({ lineNumber: 1 }).lean();
    res.status(200).json({ ...statement, lines });
  } catch (err) {
    next(err);
  }
};

export const listStatements = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const { deal: dealId = "", status = "" } = req.query;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);

    const filter = { business };
    if (dealId) filter.deal = dealId;
    if (status) filter.status = status;
    if (isScoped(req)) {
      const ownDealIds = await SaleDeal.find({ business, ...(await dealScope(req, business)) }).distinct("_id");
      filter.deal = dealId ? { $in: [dealId].filter((id) => ownDealIds.some((d) => String(d) === String(id))) } : { $in: ownDealIds };
    }

    const [data, total] = await Promise.all([
      populateStatement(SaleBuyerStatement.find(filter).sort({ periodStart: -1 }).skip((page - 1) * limit).limit(limit)).lean(),
      SaleBuyerStatement.countDocuments(filter),
    ]);
    res.status(200).json({ data, total, page, pages: Math.ceil(total / limit) || 1 });
  } catch (err) {
    next(err);
  }
};

export const deleteDraftStatement = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const statement = await findScopedStatement(req, business, req.params.id);
    if (!statement) return next(createError(404, "Statement not found"));
    if (statement.status === "approved") return next(createError(400, "Approved statements cannot be deleted"));

    await SaleBuyerStatementLine.deleteMany({ statement: statement._id });
    await statement.deleteOne();
    res.status(200).json({ success: true });
  } catch (err) {
    next(err);
  }
};

export const approveStatement = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const statement = await findScopedStatement(req, business, req.params.id);
    if (!statement) return next(createError(404, "Statement not found"));
    if (statement.status === "approved") return next(createError(400, "Statement is already approved"));
    const selfApproval = await enforceDifferentApprover({
      req,
      companyId: business,
      approverId: userId,
      preparerIds: [statement.createdBy],
      documentLabel: "buyer statement",
      targetType: "SaleBuyerStatement",
      targetId: statement._id,
      targetName: statement.statementNumber,
    });

    statement.status = "approved";
    statement.approvedAt = new Date();
    statement.approvedBy = userId;
    await statement.save();
    await selfApproval.record();

    const populated = await populateStatement(SaleBuyerStatement.findById(statement._id)).lean();
    res.status(200).json(populated);
  } catch (err) {
    next(err);
  }
};

// Reverses approval back to "draft" — approving posts no GL entries of its own (a pure reporting
// freeze), so this is a plain status flip, never a ledger reversal. Same reasoning and guard as
// ownerStatementsController.reverseStatementApproval.
export const reverseStatementApproval = async (req, res, next) => {
  try {
    const business = resolveActiveBusinessId(req);
    const userId = currentUserId(req);
    const statement = await findScopedStatement(req, business, req.params.id);
    if (!statement) return next(createError(404, "Statement not found"));
    if (statement.status !== "approved") return next(createError(400, "Only an approved statement can be reversed"));

    statement.status = "draft";
    statement.reversedAt = new Date();
    statement.reversedBy = userId;
    await statement.save();

    const populated = await populateStatement(SaleBuyerStatement.findById(statement._id)).lean();
    res.status(200).json(populated);
  } catch (err) {
    next(err);
  }
};
