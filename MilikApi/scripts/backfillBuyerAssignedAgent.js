// Gives every existing Property Sales buyer a responsible sales agent (SaleBuyer.assignedAgent), which the
// "own records only" visibility rule now uses (modules/propertySale/middleware/agentScope.js).
//
// Nobody loses access without this script: ownBuyerFilter also shows a sales agent every buyer they have an
// offer, deal or converted lead with. The backfill makes ownership explicit, so the buyer list's Sales Agent
// column is filled in and managers can filter and reassign.
//
// Source of the owner, first match wins:
//   1. the lead the buyer was converted from (its assigned agent)
//   2. the buyer's most recent deal's agent
//   3. the buyer's most recent offer's agent
// Buyers with none of these stay unassigned (visible to managers; assign them from the Buyers page).
// Only buyers that have no assignedAgent yet are touched, so re-running is safe.
//
// Usage:
//   node scripts/backfillBuyerAssignedAgent.js            (dry run, every company)
//   node scripts/backfillBuyerAssignedAgent.js --apply
import mongoose from "mongoose";
import dotenv from "dotenv";
import SaleBuyer from "../modules/propertySale/models/SaleBuyer.js";
import SaleLead from "../modules/propertySale/models/SaleLead.js";
import SaleDeal from "../modules/propertySale/models/SaleDeal.js";
import SaleOffer from "../modules/propertySale/models/SaleOffer.js";

dotenv.config();
const APPLY = process.argv.includes("--apply");

// buyerId -> agentId, newest record first, so the first value seen per buyer is the most recent
const latestAgentByBuyer = async (Model, match, buyerField, agentField) => {
  const rows = await Model.aggregate([
    { $match: { ...match, [buyerField]: { $ne: null }, [agentField]: { $ne: null } } },
    { $sort: { createdAt: -1 } },
    { $group: { _id: `$${buyerField}`, agent: { $first: `$${agentField}` } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.agent]));
};

const main = async () => {
  await mongoose.connect(process.env.MONGO_URL);
  const unassigned = await SaleBuyer.find({ $or: [{ assignedAgent: null }, { assignedAgent: { $exists: false } }] })
    .select("_id business buyerNumber").lean();
  console.log(`${unassigned.length} buyer(s) without a sales agent`);
  if (!unassigned.length) return;

  const [fromLead, fromDeal, fromOffer] = await Promise.all([
    latestAgentByBuyer(SaleLead, {}, "convertedBuyer", "assignedAgent"),
    latestAgentByBuyer(SaleDeal, {}, "buyer", "agent"),
    latestAgentByBuyer(SaleOffer, {}, "buyer", "agent"),
  ]);

  const counts = { lead: 0, deal: 0, offer: 0, none: 0 };
  const ops = [];
  for (const b of unassigned) {
    const key = String(b._id);
    const [agent, source] = fromLead.has(key) ? [fromLead.get(key), "lead"]
      : fromDeal.has(key) ? [fromDeal.get(key), "deal"]
      : fromOffer.has(key) ? [fromOffer.get(key), "offer"]
      : [null, "none"];
    counts[source]++;
    if (agent) {
      ops.push({ updateOne: { filter: { _id: b._id, assignedAgent: { $in: [null, undefined] } }, update: { $set: { assignedAgent: agent } } } });
    }
  }
  console.log(`From converted lead: ${counts.lead} · from latest deal: ${counts.deal} · from latest offer: ${counts.offer} · left unassigned: ${counts.none}`);

  if (!APPLY) {
    console.log("Dry run — nothing written. Re-run with --apply to save.");
    return;
  }
  if (ops.length) {
    const res = await SaleBuyer.bulkWrite(ops, { ordered: false });
    console.log(`Updated ${res.modifiedCount} buyer(s).`);
  }
};

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
