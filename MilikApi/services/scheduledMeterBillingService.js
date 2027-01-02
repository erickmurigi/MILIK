import MeterReading from "../models/MeterReading.js";
import { performBillMeterReading } from "../controllers/propertyController/meterReadings.js";

// Bills every meter reading that was scheduled for a billing period that has now started — the
// "Bill" a user pressed on a January reading taken on 31 Dec lands here on 1 Jan. Runs daily from
// server.js shortly after midnight Nairobi time, and catches up anything overdue (a missed run, or a
// reading whose period was edited to one already started).
//
// Safe to run again: a billed reading is no longer "scheduled", and performBillMeterReading claims
// each reading atomically before invoicing it, so an overlapping run or a user clicking Bill at the
// same moment can't bill it twice. One failure (e.g. the tenant moved out) doesn't stop the rest; the
// reading stays scheduled, is retried next run, and shows on the statement close checks.
export const processScheduledMeterBills = async ({ now = new Date(), limit = 5000 } = {}) => {
  const due = await MeterReading.find({ status: "scheduled", scheduledFor: { $lte: now } })
    .sort({ scheduledFor: 1, _id: 1 })
    .limit(limit)
    .select("_id business scheduledBy createdBy")
    .lean();

  const result = { due: due.length, billed: 0, rescheduled: 0, failed: 0, errors: [] };

  for (const reading of due) {
    // Same shape autoRentInvoicingService.js uses for its system-run invoices.
    const systemReq = { user: { isSystemAdmin: true, company: String(reading.business) } };
    try {
      const billed = await performBillMeterReading({
        req: systemReq,
        readingId: reading._id,
        // whoever scheduled it is recorded as the biller
        actorUserId: reading.scheduledBy || reading.createdBy || null,
        now,
      });
      if (billed.scheduled) result.rescheduled += 1;
      else result.billed += 1;
    } catch (err) {
      result.failed += 1;
      result.errors.push({ readingId: String(reading._id), business: String(reading.business), reason: err?.message || String(err) });
    }
  }

  return result;
};
