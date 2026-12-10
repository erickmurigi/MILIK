// Ledger Diagnostics' PMS checks reconcile to the shilling after real billing and receipting: bills,
// a debit note, part-payment, overpayment held as unapplied, a reversed receipt, and a later bill that
// uses the held money.
import { it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestLease, createTestUser, createTestChartOfAccounts } from "../test/factories.js";
import { createTenantInvoiceRecord, createTenantInvoiceNote } from "../controllers/propertyController/tenantInvoices.js";
import { createPayment, reversePayment, autoApplyPrepayments } from "../controllers/propertyController/rentPayment.js";
import { pmsReconciliations } from "./pmsReconciliations.js";
import Unit from "../models/Unit.js";

it("tenant receivables and unallocated receipts match the ledger through billing and receipting", async () => {
  const { tenant, unit, company } = await createTestLease({});
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const unitDoc = await Unit.findById(unit._id).lean();
  const now = new Date();
  const bill = (category, amount, extra = {}) => createTenantInvoiceRecord({ req: { user, body: {} }, payload: {
    business: String(company._id), tenant: String(tenant._id), unit: String(unit._id), property: String(unitDoc.property),
    category, amount, invoiceDate: now, dueDate: now, description: `${category} ${amount}`, ...extra,
  } });
  let ref = 0;
  const pay = async (amount) => (await callController(createPayment, { user, body: {
    tenant: String(tenant._id), unit: String(unit._id), amount, referenceNumber: `RC-${Date.now()}-${++ref}`,
    cashbook: "Main Cashbook", paymentMethod: "cash", paymentDate: now, isConfirmed: true,
  } })).payload;
  const check = async (step) => {
    const recs = await pmsReconciliations(company._id);
    for (const key of ["pms-tenant-receivables", "pms-unallocated-receipts"]) {
      const rec = recs.find((r) => r.key === key);
      if (rec) expect({ step, key, difference: rec.difference, gl: rec.gl, sub: rec.subledger }).toEqual({ step, key, difference: 0, gl: rec.gl, sub: rec.subledger });
    }
    return recs;
  };

  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 10);
  await bill("RENT_CHARGE", 10000, { invoiceDate: lastMonth, dueDate: lastMonth });
  await bill("UTILITY_CHARGE", 3000, { metadata: { utilityType: "Water" } });
  await callController(createTenantInvoiceNote, { user, body: {
    noteType: "DEBIT_NOTE", tenantId: String(tenant._id), propertyId: String(unitDoc.property), noteDate: now,
    lines: [{ category: "UTILITY_CHARGE", description: "Water top-up", amount: 1000, metadata: { billItemKey: "utility:water", utilityType: "Water" } }],
  } });
  let recs = await check("billed");
  expect(recs.find((r) => r.key === "pms-tenant-receivables")).toMatchObject({ gl: 14000, subledger: 14000 });

  await pay(9000);                         // part-payment
  await check("part paid");
  const over = await pay(8000);            // clears the rest (5,000) and holds 3,000
  recs = await check("overpaid");
  expect(recs.find((r) => r.key === "pms-unallocated-receipts")).toMatchObject({ gl: 3000, subledger: 3000 });

  await callController(reversePayment, { user, params: { id: String(over._id) }, body: { reason: "Bounced" } });
  await check("receipt reversed");

  const again = await pay(8000);
  expect(again.allocationSummary.unapplied).toBeGreaterThan(0);
  const next = await bill("RENT_CHARGE", 10000, { invoiceDate: now });
  await autoApplyPrepayments({ businessId: String(company._id), tenantId: String(tenant._id), invoice: next.invoice || next, actorId: user._id });
  await check("prepayment applied to a later bill");
}, 180000);
