// Scheduled meter-reading billing: a reading whose billing period hasn't started is put on the
// schedule instead of billed, "Bill now" needs meterReadings.billEarly, meter bills are dated inside
// their billing period and never hit the monthly rent/utility period guard, and the daily job bills
// due scheduled readings exactly once.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestLease, createTestUnit, createTestUser } from "../../test/factories.js";
import MeterReading from "../../models/MeterReading.js";
import TenantInvoice from "../../models/TenantInvoice.js";
import {
  billMeterReading,
  billMeterReadingsBatch,
  unscheduleMeterReading,
  updateMeterReading,
  getMeterReadings,
  meterPeriodStart,
} from "./meterReadings.js";
import { createTenantInvoiceRecord } from "./tenantInvoices.js";
import { processScheduledMeterBills } from "../../services/scheduledMeterBillingService.js";

const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const periodOf = (monthOffset = 0) => {
  const d = new Date(Date.now() + EAT_OFFSET_MS);
  const shifted = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + monthOffset, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
};
const CURRENT = periodOf(0);
const NEXT = periodOf(1);
const PREVIOUS = periodOf(-1);

const setup = async () => {
  const year = new Date().getFullYear();
  const ctx = await createTestLease({ startDate: new Date(year - 2, 0, 1), endDate: new Date(year + 2, 0, 1) });
  const user = await createTestUser({ company: ctx.company });
  return { ...ctx, user };
};

const makeReading = ({ company, property, unit, tenant }, overrides = {}) =>
  MeterReading.create({
    business: company._id,
    property: property._id,
    unit: unit._id,
    tenant: tenant?._id || null,
    utilityType: "Water",
    billingPeriod: CURRENT,
    readingDate: new Date(Date.now() - 60 * 1000),
    previousReading: 0,
    currentReading: 40,
    unitsConsumed: 40,
    rate: 20,
    amount: 800,
    status: "draft",
    ...overrides,
  });

// A fixed (non-meter) water bill, booked the way monthly utility billing books it.
const bookWaterInvoice = ({ company, property, landlord, tenant, unit, user }, invoiceDate) =>
  createTenantInvoiceRecord({
    req: { user, body: {} },
    payload: {
      business: String(company._id),
      property: String(property._id),
      landlord: String(landlord._id),
      tenant: String(tenant._id),
      unit: String(unit._id),
      category: "UTILITY_CHARGE",
      amount: 500,
      description: "Water",
      invoiceDate,
      dueDate: invoiceDate,
      metadata: { utilityType: "Water" },
    },
  });

const bill = (user, reading, body = {}) =>
  callController(billMeterReading, { user, params: { id: String(reading._id) }, body });

const invoiceFor = (reading) => TenantInvoice.findOne({ "metadata.meterReadingId": String(reading._id) }).lean();

describe("billMeterReading — scheduling", () => {
  it("schedules a reading whose billing period hasn't started instead of billing it", async () => {
    const c = await setup();
    const reading = await makeReading(c, { billingPeriod: NEXT });

    const { statusCode, payload } = await bill(c.user, reading);

    expect(statusCode).toBe(200);
    expect(payload).toMatchObject({ success: true, scheduled: true });
    expect(payload.message).toMatch(/^Scheduled: bills on 1 \w{3} \d{4}$/);
    expect(payload.data.status).toBe("scheduled");
    expect(new Date(payload.data.scheduledFor).getTime()).toBe(meterPeriodStart(NEXT).getTime());
    expect(await invoiceFor(reading)).toBeNull();

    // asking again keeps it scheduled, still no invoice
    const again = await bill(c.user, reading);
    expect(again.payload.scheduled).toBe(true);
    expect(await TenantInvoice.countDocuments({ tenant: c.tenant._id })).toBe(0);
  });

  it("bills the reported case: this month's reading taken last month, with last month's water invoice booked", async () => {
    const c = await setup();
    const start = meterPeriodStart(CURRENT);
    await bookWaterInvoice(c, new Date(start.getTime() - 10 * DAY_MS));
    // taken at 21:00 EAT on the last day of the previous month
    const reading = await makeReading(c, { readingDate: new Date(start.getTime() - EAT_OFFSET_MS) });

    const { statusCode, payload } = await bill(c.user, reading);

    expect(statusCode).toBe(200);
    expect(payload.scheduled).toBe(false);
    expect(new Date(payload.invoice.invoiceDate).getTime()).toBe(start.getTime());
    expect(payload.reading.status).toBe("billed");
  });

  it("bills a reading inside its period immediately, dated the reading date", async () => {
    const c = await setup();
    const readingDate = new Date(Date.now() - 60 * 1000);
    const reading = await makeReading(c, { readingDate });

    const { statusCode, payload } = await bill(c.user, reading);

    expect(statusCode).toBe(200);
    expect(payload.scheduled).toBe(false);
    expect(payload.message).toBe("Meter reading billed successfully.");
    expect(new Date(payload.invoice.invoiceDate).getTime()).toBe(readingDate.getTime());
  });

  it("billNow needs meterReadings.billEarly; with it the bill is dated the period start and not blocked by the previous month's water bill", async () => {
    const c = await setup();
    await bookWaterInvoice(c, meterPeriodStart(CURRENT));
    const reading = await makeReading(c, { billingPeriod: NEXT });

    const clerk = {
      ...c.user,
      adminAccess: false,
      permissions: { meterReadings: { view: true, create: true, billEarly: false } },
    };
    await expect(bill(clerk, reading, { billNow: true })).rejects.toMatchObject({
      status: 403,
      message: expect.stringMatching(/before its billing period starts/i),
    });
    expect((await MeterReading.findById(reading._id).lean()).status).toBe("draft");

    const { statusCode, payload } = await bill(c.user, reading, { billNow: true });
    expect(statusCode).toBe(200);
    expect(payload.scheduled).toBe(false);
    expect(new Date(payload.invoice.invoiceDate).getTime()).toBe(meterPeriodStart(NEXT).getTime());
  });

  it("billNow also bills a reading that is already scheduled", async () => {
    const c = await setup();
    const reading = await makeReading(c, { billingPeriod: NEXT });
    await bill(c.user, reading);

    const { payload } = await bill(c.user, reading, { billNow: true });
    expect(payload.scheduled).toBe(false);
    expect(payload.reading.status).toBe("billed");
  });

  it("never bills the same reading twice", async () => {
    const c = await setup();
    const reading = await makeReading(c);

    await bill(c.user, reading);
    await expect(bill(c.user, reading)).rejects.toMatchObject({ status: 409 });

    const racer = await makeReading(c, { utilityType: "Electricity" });
    const results = await Promise.allSettled([bill(c.user, racer), bill(c.user, racer)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected").reason).toMatchObject({ status: 409 });
    expect(await TenantInvoice.countDocuments({ "metadata.meterReadingId": String(racer._id) })).toBe(1);
  });

  it("keeps the monthly guard for fixed (non-meter) utility bills", async () => {
    const c = await setup();
    const date = meterPeriodStart(CURRENT);
    await bookWaterInvoice(c, date);
    await expect(bookWaterInvoice(c, new Date(date.getTime() + DAY_MS))).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringMatching(/utility invoice already exists for this tenant/i),
    });
  });
});

describe("billMeterReadingsBatch — scheduling", () => {
  it("schedules not-yet-started readings (kept out of succeeded) and bills the rest dated inside their period", async () => {
    const c = await setup();
    const start = meterPeriodStart(CURRENT);
    const future = await makeReading(c, { billingPeriod: NEXT });
    const lateRead = await makeReading(c, { utilityType: "Electricity", readingDate: new Date(start.getTime() - 60 * 60 * 1000) });

    const { statusCode, payload } = await callController(billMeterReadingsBatch, {
      user: c.user,
      body: { readingIds: [String(future._id), String(lateRead._id)] },
    });

    expect(statusCode).toBe(200);
    expect(payload.succeededCount).toBe(1);
    expect(payload.scheduledCount).toBe(1);
    expect(payload.failedCount).toBe(0);
    expect(payload.succeeded[0]).toMatchObject({ id: String(lateRead._id), scheduled: false });
    expect(payload.scheduled[0]).toMatchObject({ id: String(future._id), scheduled: true });
    expect((await MeterReading.findById(future._id).lean()).status).toBe("scheduled");
    expect(new Date((await invoiceFor(lateRead)).invoiceDate).getTime()).toBe(start.getTime());
  });

  it("bills early with billNow for someone with the right", async () => {
    const c = await setup();
    const future = await makeReading(c, { billingPeriod: NEXT });
    const { payload } = await callController(billMeterReadingsBatch, {
      user: c.user,
      body: { readingIds: [String(future._id)], billNow: true },
    });
    expect(payload.scheduledCount).toBe(0);
    expect(payload.succeeded[0].scheduled).toBe(false);
  });
});

describe("unschedule, edit and list", () => {
  it("unschedules back to draft and clears the schedule", async () => {
    const c = await setup();
    const reading = await makeReading(c, { billingPeriod: NEXT });
    await bill(c.user, reading);

    const { statusCode, payload } = await callController(unscheduleMeterReading, { user: c.user, params: { id: String(reading._id) } });
    expect(statusCode).toBe(200);
    expect(payload.success).toBe(true);
    expect(payload.data.status).toBe("draft");
    expect(payload.data.scheduledFor).toBeNull();

    await expect(
      callController(unscheduleMeterReading, { user: c.user, params: { id: String(reading._id) } })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("editing a scheduled reading keeps it scheduled and follows its new period", async () => {
    const c = await setup();
    const reading = await makeReading(c, { billingPeriod: NEXT });
    await bill(c.user, reading);

    const { payload } = await callController(updateMeterReading, {
      user: c.user,
      params: { id: String(reading._id) },
      body: { billingPeriod: CURRENT, currentReading: 50 },
    });
    expect(payload.status).toBe("scheduled");
    expect(new Date(payload.scheduledFor).getTime()).toBe(meterPeriodStart(CURRENT).getTime());

    // its period has started, so the next run bills it
    expect(await processScheduledMeterBills()).toMatchObject({ due: 1, billed: 1 });
  });

  it("list returns scheduledCount and scheduledAmount", async () => {
    const c = await setup();
    const reading = await makeReading(c, { billingPeriod: NEXT, amount: 750 });
    await bill(c.user, reading);
    await makeReading(c, { utilityType: "Electricity" });

    const { payload } = await callController(getMeterReadings, { user: c.user, query: { property: String(c.property._id) } });
    expect(payload.total).toBe(2);
    expect(payload.scheduledCount).toBe(1);
    expect(payload.scheduledAmount).toBe(750);

    const onlyScheduled = await callController(getMeterReadings, { user: c.user, query: { status: "scheduled" } });
    expect(onlyScheduled.payload.data).toHaveLength(1);
  });
});

describe("processScheduledMeterBills", () => {
  it("bills due scheduled readings dated the period start, leaves future ones, and is idempotent", async () => {
    const c = await setup();
    const start = meterPeriodStart(CURRENT);
    const due = await makeReading(c, {
      readingDate: new Date(start.getTime() - 2 * 60 * 60 * 1000),
      status: "scheduled",
      scheduledFor: start,
      scheduledBy: c.user._id,
    });
    // last month's fixed water bill must not block it
    await bookWaterInvoice(c, meterPeriodStart(PREVIOUS));
    const notYet = await makeReading(c, { utilityType: "Electricity", billingPeriod: NEXT });
    await bill(c.user, notYet);

    const first = await processScheduledMeterBills();
    expect(first).toMatchObject({ due: 1, billed: 1, failed: 0 });

    expect((await MeterReading.findById(due._id).lean()).status).toBe("billed");
    const invoice = await invoiceFor(due);
    expect(new Date(invoice.invoiceDate).getTime()).toBe(start.getTime());
    expect(String(invoice.createdBy)).toBe(String(c.user._id));
    expect((await MeterReading.findById(notYet._id).lean()).status).toBe("scheduled");

    const second = await processScheduledMeterBills();
    expect(second).toMatchObject({ due: 0, billed: 0, failed: 0 });
    expect(await TenantInvoice.countDocuments({ "metadata.meterReadingId": String(due._id) })).toBe(1);
  });

  it("one failure doesn't stop the rest", async () => {
    const c = await setup();
    const start = meterPeriodStart(CURRENT);
    const { unit: vacantUnit } = await createTestUnit({ property: c.property, company: c.company });
    const vacant = await makeReading({ ...c, unit: vacantUnit, tenant: null }, { status: "scheduled", scheduledFor: start });
    const good = await makeReading(c, { utilityType: "Electricity", status: "scheduled", scheduledFor: start });

    const result = await processScheduledMeterBills();
    expect(result).toMatchObject({ due: 2, billed: 1, failed: 1 });
    expect(result.errors[0].reason).toMatch(/no active tenant/i);
    expect((await MeterReading.findById(good._id).lean()).status).toBe("billed");
    expect((await MeterReading.findById(vacant._id).lean()).status).toBe("scheduled");
  });
});
