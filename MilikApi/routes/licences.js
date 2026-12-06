// System Administration → Licences. Milik admins only.
import express from "express";
import mongoose from "mongoose";
import { verifyUser } from "../controllers/verifyToken.js";
import { isSystemAdminUser } from "../utils/permissionControl.js";
import { createError } from "../utils/error.js";
import { logAuditEvent } from "../utils/auditLogger.js";
import Company, { LICENCE_PLANS } from "../models/Company.js";
import User from "../models/User.js";
import Client from "../modules/clients/models/Client.js";
import ClientContract from "../modules/clients/models/ClientContract.js";
import { getLicenceProvider, refreshLicences, requireLicenceProvider } from "../services/licenceService.js";
import { requireStepUp } from "../services/adminTwoFactorService.js";

const router = express.Router();

const requireMilikAdmin = (req, _res, next) =>
  isSystemAdminUser(req.user) ? next() : next(createError(403, "Only Milik admins can manage licences"));

router.use(verifyUser, requireMilikAdmin);

const idOrNull = (v) => (v && mongoose.Types.ObjectId.isValid(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

// The fee lines a licence contract bills: the recurring fee and the one-off implementation fee.
const summarizeContract = (c) => {
  if (!c) return null;
  const lines = c.lines || [];
  const recurring = lines.find((l) => l.billingFrequency && l.billingFrequency !== "one_off");
  const oneOff = lines.filter((l) => l.billingFrequency === "one_off");
  const lineTotal = (l) => Number(l.quantity || 1) * Number(l.unitPrice || 0) * (1 - Number(l.discountPercent || 0) / 100);
  return {
    _id: c._id,
    contractNumber: c.contractNumber,
    client: c.client,
    status: c.status,
    startDate: c.startDate,
    currency: c.currency || "KES",
    fee: recurring ? lineTotal(recurring) : 0,
    billingFrequency: recurring?.billingFrequency || null,
    implementationFee: oneOff.reduce((s, l) => s + lineTotal(l), 0),
    mrr: c.mrr || 0,
  };
};

const CONTRACT_FIELDS = "contractNumber client status startDate currency lines mrr";

router.get("/", async (_req, res, next) => {
  try {
    const provider = await getLicenceProvider();
    const companies = await Company.find({ isLicenceProvider: { $ne: true } })
      .select("companyName companyCode isActive accountStatus locked licence createdAt")
      .sort({ companyName: 1 })
      .lean();

    const ids = companies.map((c) => c._id);
    const clientIds = companies.map((c) => c.licence?.client).filter(Boolean);
    const contractIds = companies.map((c) => c.licence?.contract).filter(Boolean);
    const [seatRows, clients, contracts] = await Promise.all([
      // same rule as assertSeatAvailable: one seat per user, in their home company
      User.aggregate([
        { $match: { isActive: { $ne: false }, isSystemAuditUser: { $ne: true }, isSystemAdmin: { $ne: true }, superAdminAccess: { $ne: true }, $or: [{ primaryCompany: { $in: ids } }, { primaryCompany: null, company: { $in: ids } }] } },
        { $group: { _id: { $ifNull: ["$primaryCompany", "$company"] }, n: { $sum: 1 } } },
      ]),
      clientIds.length ? Client.find({ _id: { $in: clientIds } }).select("clientCode name").lean() : [],
      contractIds.length ? ClientContract.find({ _id: { $in: contractIds } }).select(CONTRACT_FIELDS).lean() : [],
    ]);
    const seats = new Map(seatRows.map((r) => [String(r._id), r.n]));
    const clientById = new Map(clients.map((c) => [String(c._id), c]));
    const contractById = new Map(contracts.map((c) => [String(c._id), summarizeContract(c)]));

    res.json({
      provider,
      companies: companies.map((c) => ({
        _id: c._id,
        companyName: c.companyName,
        companyCode: c.companyCode,
        isActive: c.isActive,
        locked: !!c.locked,
        createdAt: c.createdAt,
        usersCount: seats.get(String(c._id)) || 0,
        licence: c.licence || { plan: "none", status: "unmanaged" },
        client: c.licence?.client ? clientById.get(String(c.licence.client)) || null : null,
        contract: c.licence?.contract ? contractById.get(String(c.licence.contract)) || null : null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// Provider clients and their contracts, for the licence editor's pickers.
router.get("/options", async (_req, res, next) => {
  try {
    const provider = await requireLicenceProvider();
    const [clients, contracts] = await Promise.all([
      Client.find({ business: provider._id, status: { $nin: ["churned", "blacklisted"] } }).select("clientCode name email phone").sort({ name: 1 }).lean(),
      ClientContract.find({ business: provider._id, status: { $nin: ["cancelled"] } }).select(CONTRACT_FIELDS).sort({ createdAt: -1 }).lean(),
    ]);
    res.json({ provider, clients, contracts: contracts.map(summarizeContract) });
  } catch (err) {
    next(err);
  }
});

router.post("/refresh", async (req, res, next) => {
  try {
    res.json(await refreshLicences({ req }));
  } catch (err) {
    next(err);
  }
});

router.put("/:companyId", requireStepUp, async (req, res, next) => {
  try {
    // lean read + targeted $set: a .save() on a partially-selected Company runs the
    // pre('validate') normalizer over the unselected fields and resets modules, payment
    // integration, email profiles etc. to defaults — never save a projected Company.
    const company = await Company.findById(req.params.companyId).select("companyName isLicenceProvider licence").lean();
    if (!company) return next(createError(404, "Company not found"));
    if (company.isLicenceProvider) return next(createError(400, "The licence provider company does not have a licence"));

    const body = req.body || {};
    const plan = LICENCE_PLANS.includes(body.plan) ? body.plan : company.licence?.plan || "none";
    const client = idOrNull(body.client);
    const contract = idOrNull(body.contract);

    if (client || contract) {
      const provider = await requireLicenceProvider();
      if (client && !(await Client.exists({ _id: client, business: provider._id }))) {
        return next(createError(400, `Client not found in ${provider.companyName}`));
      }
      if (contract) {
        const c = await ClientContract.findOne({ _id: contract, business: provider._id }).select("client").lean();
        if (!c) return next(createError(400, `Contract not found in ${provider.companyName}`));
        if (client && String(c.client) !== String(client)) return next(createError(400, "That contract belongs to a different client"));
      }
      // one contract pays for one company
      if (contract) {
        const taken = await Company.findOne({ _id: { $ne: company._id }, "licence.contract": contract }).select("companyName").lean();
        if (taken) return next(createError(409, `That contract is already the licence for ${taken.companyName}`));
      }
    }
    if (["subscription", "perpetual"].includes(plan) && !client) {
      return next(createError(400, "Pick the client this company is billed to"));
    }
    if (plan === "trial" && body.trialEndsAt && Number.isNaN(new Date(body.trialEndsAt).getTime())) {
      return next(createError(400, "Trial end date is not valid"));
    }

    const before = company.licence || {};
    const graceDays = Math.min(90, Math.max(0, Math.trunc(Number(body.graceDays ?? before.graceDays ?? 7))));
    const maxUsers = Math.max(0, Math.trunc(Number(body.maxUsers ?? before.maxUsers ?? 0)));
    const settings = {
      plan,
      client,
      contract: client ? contract : null,
      trialEndsAt: plan === "trial" && body.trialEndsAt ? new Date(body.trialEndsAt) : null,
      graceDays,
      autoSuspend: body.autoSuspend !== false && body.autoSuspend !== "false",
      maxUsers,
      notes: String(body.notes ?? before.notes ?? "").trim().slice(0, 1000),
    };
    await Company.updateOne(
      { _id: company._id },
      { $set: Object.fromEntries(Object.entries(settings).map(([k, v]) => [`licence.${k}`, v])) },
      { runValidators: true }
    );

    await logAuditEvent({
      req,
      company: company._id,
      action: "licence.update",
      category: "company",
      severity: "important",
      targetType: "Company",
      targetId: company._id,
      targetName: company.companyName,
      message: `Updated licence of ${company.companyName}: ${plan}${maxUsers ? `, ${maxUsers} users` : ""}, ${graceDays} grace days`,
      metadata: { before: { plan: before.plan, client: before.client, contract: before.contract, maxUsers: before.maxUsers, graceDays: before.graceDays }, after: { plan, client, contract, maxUsers, graceDays } },
    });

    await refreshLicences({ companyIds: [company._id], req });
    const fresh = await Company.findById(company._id).select("locked licence").lean();
    res.json({ success: true, locked: !!fresh.locked, licence: fresh.licence });
  } catch (err) {
    next(err);
  }
});

export default router;
