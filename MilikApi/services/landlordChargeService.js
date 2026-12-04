// Costs the company pays on a landlord's property and deducts on their next statement.
import ExpenseProperty from "../models/ExpenseProperty.js";
import ProcessedStatement from "../models/ProcessedStatement.js";

const lastStatementCutoff = async (business, property) => {
  const last = await ProcessedStatement.findOne({ business, property, status: { $ne: "reversed" } })
    .sort({ cutoffAt: -1 }).select("cutoffAt periodEnd").lean();
  return last ? new Date(last.cutoffAt || last.periodEnd) : null;
};

// A cost dated inside a period already settled with the landlord goes on their next statement instead
const openDate = async (business, property, date) => {
  const cutoff = await lastStatementCutoff(business, property);
  return cutoff && date <= cutoff ? new Date(cutoff.getTime() + 1) : date;
};

/** items: [{ property, unit, amount }]. Charging the same source twice does nothing. Returns the first record. */
export const chargeLandlords = async ({ business, sourceId, items, category, description, date }) => {
  const existing = await ExpenseProperty.findOne({ business, sourceId: String(sourceId) });
  if (existing) return existing;
  const records = await Promise.all(items.map(async (item) => ({
    ...item, business, sourceId: String(sourceId), category, description, date: await openDate(business, item.property, date),
  })));
  return (await ExpenseProperty.insertMany(records))[0];
};

/** Takes a cost off the landlord's account: removed if not yet on a processed statement, else refunded on the next. */
export const cancelLandlordCharges = async ({ business, sourceId, recordId = null }) => {
  const records = await ExpenseProperty.find({ business, $or: [{ sourceId: String(sourceId) }, ...(recordId ? [{ _id: recordId }] : [])] }).lean();
  if (records.some((r) => r.amount < 0)) return; // already refunded
  for (const { _id, createdAt: _created, updatedAt: _updated, ...record } of records) {
    const cutoff = await lastStatementCutoff(business, record.property);
    if (!cutoff || record.date > cutoff) await ExpenseProperty.deleteOne({ _id });
    else {
      const refundDate = await openDate(business, record.property, new Date());
      await ExpenseProperty.create({ ...record, sourceId: String(sourceId), amount: -record.amount, description: `Refund: ${record.description}`, date: refundDate });
    }
  }
};
