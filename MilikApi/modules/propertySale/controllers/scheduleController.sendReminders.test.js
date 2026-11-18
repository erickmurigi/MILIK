// sendReminders was refactored to delegate its actual send-loop to overdueReminderService's
// sendRemindersForItems (shared with the new daily cron) — this locks in that the manual,
// staff-triggered endpoint still behaves exactly as before the extraction.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import { sendReminders } from "./scheduleController.js";

const setup = async () => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, o = {}) => callController(fn, { user, ...o });
  const listing = await SaleListing.create({ business, listingNumber: "L-SR-1", title: "Unit SR", askingPrice: 1_000_000, unitNumber: "U-SR-1" });
  const buyer = await SaleBuyer.create({ business, buyerNumber: "B-SR-1", fullName: "Buyer SR", phone: "0722000111", email: "sr1@example.com" });
  const deal = await SaleDeal.create({ business, dealNumber: "D-SR-1", listing: listing._id, buyer: buyer._id, agreedPrice: 1_000_000, status: "active" });
  const item = await SalePaymentSchedule.create({
    business, deal: deal._id, installmentNumber: 1,
    dueDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
    expectedAmount: 100_000, status: "overdue",
  });
  return { call, item };
};

describe("sendReminders", () => {
  it("sends for the staff-selected item and reports it", async () => {
    const { call, item } = await setup();
    const res = await call(sendReminders, { body: { itemIds: [String(item._id)], channel: "sms" } });
    expect(res.payload).toMatchObject({ sent: 1, failed: 0, total: 1, errors: [] });
  });

  it("rejects an empty itemIds list", async () => {
    const { call } = await setup();
    await expect(call(sendReminders, { body: { itemIds: [] } })).rejects.toThrow(/No schedule item IDs/);
  });

  it("rejects an invalid channel", async () => {
    const { call, item } = await setup();
    await expect(call(sendReminders, { body: { itemIds: [String(item._id)], channel: "carrier_pigeon" } })).rejects.toThrow(/channel must be/);
  });
});
