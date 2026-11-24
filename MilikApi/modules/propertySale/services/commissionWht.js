// Withholding tax on an agent's commission. Which rate applies is decided by the agent (it depends on who is
// paid, not on the deal):
//   employee            → 0 (taxed through PAYE in payroll)
//   agent WHT "exempt"  → 0 (exemption certificate on file)
//   agent WHT "custom"  → the agent's own rate
//   otherwise           → the company default (Sales settings → commission defaults)
// A rate typed on a deal, or changed on one commission, is an override (whtOverridden) that settings changes
// never touch. WHT only reaches the ledger at payout (proportionally, from the commission's whtAmount), so an
// open commission with nothing paid out can change rate with no posting at all.
import SaleAgent from "../models/SaleAgent.js";
import SaleCommission from "../models/SaleCommission.js";
import SaleSettings from "../models/SaleSettings.js";
import { calcWithholding, clampWhtRate } from "../../../utils/withholdingTax.js";

// Used when the company has not set a default: the statutory rate on commission
const DEFAULT_COMMISSION_WHT_RATE = 5;

export const AGENT_WHT_MODES = ["default", "exempt", "custom"];

export const companyWhtRate = async (business) => {
  const settings = await SaleSettings.findOne({ business }).select("commissionDefaults.whtRate").lean();
  return clampWhtRate(settings?.commissionDefaults?.whtRate, DEFAULT_COMMISSION_WHT_RATE);
};

export const agentWhtRate = (agent, companyRate) => {
  if (!agent) return companyRate;
  if (agent.agentType === "employee" || agent.whtMode === "exempt") return 0;
  if (agent.whtMode === "custom" && agent.whtRate != null) return clampWhtRate(agent.whtRate, companyRate);
  return companyRate;
};

// Open = not paid, not cancelled, and nothing paid out yet (a part-paid commission has already withheld tax
// on what was paid, so its rate can't change under it).
export const OPEN_FOR_WHT = { status: { $in: ["pending", "approved"] }, $or: [{ paidOutAmount: { $exists: false } }, { paidOutAmount: { $lte: 0 } }] };

/**
 * Re-applies the agent/company rule to open, non-overridden commissions — after an agent's WHT setting or the
 * company default changes. agentIds null = every agent in the business. Returns how many commissions changed.
 */
export const resyncOpenCommissionWht = async ({ business, agentIds = null, userId = null }) => {
  const filter = { business, ...OPEN_FOR_WHT, whtOverridden: { $ne: true } };
  if (agentIds) filter.agent = { $in: agentIds };
  const commissions = await SaleCommission.find(filter).select("agent commissionAmount whtRate").lean();
  if (!commissions.length) return 0;

  const [companyRate, agents] = await Promise.all([
    companyWhtRate(business),
    SaleAgent.find({ business, _id: { $in: [...new Set(commissions.map((c) => String(c.agent)))] } }).select("agentType whtMode whtRate").lean(),
  ]);
  const agentById = new Map(agents.map((a) => [String(a._id), a]));
  const ops = [];
  for (const c of commissions) {
    const rate = agentWhtRate(agentById.get(String(c.agent)), companyRate);
    if (rate === Number(c.whtRate)) continue;
    const { whtRate, whtAmount, netAmount } = calcWithholding(c.commissionAmount, rate);
    ops.push({ updateOne: { filter: { _id: c._id, business, ...OPEN_FOR_WHT }, update: { $set: { whtRate, whtAmount, netAmount, updatedBy: userId } } } });
  }
  if (ops.length) await SaleCommission.bulkWrite(ops, { ordered: false });
  return ops.length;
};
