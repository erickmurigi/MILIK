// "Billed outside Milik up to": periods invoiced by hand before the contract was set up are never
// billed by a run — including after a duplicate run invoice is cancelled. Plus the billing run's
// catch-up flag and "this month only".
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import Client from "../models/Client.js";
import ClientInvoice from "../models/ClientInvoice.js";
import ClientBillingSchedule from "../models/ClientBillingSchedule.js";
import { createContract, submitContract, setBilledOutside, changeSchedulePeriod } from "./contractsController.js";
import { previewBillingRun, executeBillingRun } from "./billingController.js";
import { cancelInvoice } from "./invoicesController.js";

const setup = async () => {
  const company = await createTestCompany({ modules: { clients: true } });
  await createTestChartOfAccounts(company._id);
  const user = { _id: (await createTestUser({ company })).id, company: String(company._id), adminAccess: true };
  const lex = await Client.create({ business: company._id, name: "Lex Car Wash", clientCode: "CLT-00001" });
  const created = await callController(createContract, {
    user,
    body: {
      client: String(lex._id), startDate: "2026-06-01", endDate: "2027-05-31", billingDay: 1, escalationPercent: 0,
      lines: [{ itemName: "Subscription", quantity: 1, unitPrice: 6000, billingFrequency: "monthly", taxCodeKey: "vat_exempt" }],
    },
  });
  const contractId = created.payload.contract._id;
  await callController(submitContract, { user, params: { id: contractId } });
  return { company, user, lex, contractId };
};

describe("Billed outside Milik", () => {
  it("flags catch-up months in the preview, and 'this month only' bills just the month", async () => {
    const { user } = await setup();
    const preview = await callController(previewBillingRun, { user, query: { period: "2026-12" } });
    expect(preview.payload.invoices[0].total).toBe(6000 * 7); // June–December
    expect(preview.payload.invoices[0].earlierPeriods).toBe(6);
    expect(preview.payload.catchUpInvoiceCount).toBe(1);

    const onlyDec = await callController(previewBillingRun, { user, query: { period: "2026-12", currentOnly: "true" } });
    expect(onlyDec.payload.invoices[0].total).toBe(6000);
    expect(onlyDec.payload.invoices[0].earlierPeriods).toBe(0);
    expect(onlyDec.payload.catchUpInvoiceCount).toBe(0);
  }, 60000);

  it("marks the hand-invoiced months, previews exactly which, and the run bills only December", async () => {
    const { company, user, contractId } = await setup();

    const dry = await callController(setBilledOutside, { user, params: { id: contractId }, body: { until: "2026-11-30", reference: "CINV-00007", dryRun: true } });
    expect(dry.payload.skip).toHaveLength(6);
    expect(await ClientBillingSchedule.countDocuments({ contract: contractId, status: "skipped" })).toBe(0); // dry run wrote nothing

    const set = await callController(setBilledOutside, { user, params: { id: contractId }, body: { until: "2026-11-30", reference: "CINV-00007" } });
    expect(set.payload.skipped).toBe(6);
    const skippedRow = await ClientBillingSchedule.findOne({ contract: contractId, status: "skipped" }).lean();
    expect(skippedRow.statusReason).toBe("Billed outside Milik (CINV-00007)");

    // A single marked period can't be released on its own — the date governs it.
    await expect(callController(changeSchedulePeriod("release"), { user, params: { id: contractId, rowId: String(skippedRow._id) } })).rejects.toMatchObject({ status: 400 });

    const run = await callController(executeBillingRun, { user, body: { period: "2026-12" } });
    expect(run.payload.run.invoiceCount).toBe(1);
    expect(run.payload.run.total).toBe(6000);
    const inv = await ClientInvoice.findOne({ business: company._id, billingRun: run.payload.run._id }).lean();
    expect(inv.lineItems).toHaveLength(1);
  }, 60000);

  it("a duplicate run invoice can be cancelled without its old months coming back", async () => {
    const { company, user, contractId } = await setup();
    // The mistake: run first (bills June–December), then mark June–November as billed by hand.
    const first = await callController(executeBillingRun, { user, body: { period: "2026-12" } });
    expect(first.payload.run.total).toBe(42000);
    const dup = await ClientInvoice.findOne({ business: company._id, billingRun: first.payload.run._id }).lean();

    const set = await callController(setBilledOutside, { user, params: { id: contractId }, body: { until: "2026-11-30", reference: "CINV-00007" } });
    expect(set.payload.skipped).toBe(0); // invoiced periods are never touched

    await callController(cancelInvoice, { user, params: { id: String(dup._id) }, body: { reason: "Duplicate of manual invoices" } });
    const rerun = await callController(executeBillingRun, { user, body: { period: "2026-12" } });
    expect(rerun.payload.run.invoiceCount).toBe(1);
    expect(rerun.payload.run.total).toBe(6000); // only December
    expect(await ClientBillingSchedule.countDocuments({ contract: contractId, status: "skipped", holdSource: "billed_outside" })).toBe(6);
  }, 90000);

  it("moving the date earlier or clearing it makes those months billable again", async () => {
    const { user, contractId } = await setup();
    await callController(setBilledOutside, { user, params: { id: contractId }, body: { until: "2026-11-30" } });
    const earlier = await callController(setBilledOutside, { user, params: { id: contractId }, body: { until: "2026-08-31" } });
    expect(earlier.payload.released).toBe(3); // Sep, Oct, Nov
    const cleared = await callController(setBilledOutside, { user, params: { id: contractId }, body: { until: null } });
    expect(cleared.payload.released).toBe(3); // Jun, Jul, Aug
    expect(await ClientBillingSchedule.countDocuments({ contract: contractId, status: "skipped" })).toBe(0);
  }, 60000);
});
