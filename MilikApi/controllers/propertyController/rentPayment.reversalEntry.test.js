// Reversing a receipt creates a reversal entry (reversalOf = original) that copies the original's
// allocations as positive figures. Nothing may treat that entry as live money: it used to add a
// reversed deposit back as "collected", and it blocked deleting the invoice the reversed receipt paid.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestLease, createTestUser, createTestChartOfAccounts, allowSelfApproval } from "../../test/factories.js";
import { createTestTenantInvoice } from "../../test/factories.payments.js";
import { createPayment, reversePayment } from "./rentPayment.js";
import { deleteTenantInvoice } from "./tenantInvoices.js";
import { computeTenantDepositPosition } from "../../services/tenantDepositService.js";
import RentPayment from "../../models/RentPayment.js";

const setup = async () => {
  const lease = await createTestLease({});
  const { tenant, unit, property, company, landlord } = lease;
  const user = await createTestUser({ company });
  const accounts = await createTestChartOfAccounts(company._id);
  const chartAccount = accounts.find((a) => a.code === "1200") || accounts[0];
  await allowSelfApproval(company);
  const invoice = await createTestTenantInvoice({
    company, property, landlord, tenant, unit, chartAccount, createdBy: user,
    category: "DEPOSIT_CHARGE", amount: 14000, invoiceDate: new Date(2026, 11, 1), dueDate: new Date(2026, 11, 5),
  });
  const receipt = await callController(createPayment, {
    user,
    body: {
      tenant: String(tenant._id), unit: String(unit._id), amount: 14000,
      referenceNumber: `DEP-${Date.now()}-${Math.random()}`,
      cashbook: "Main Cashbook", paymentMethod: "mobile_money",
      paymentDate: new Date(2026, 11, 2), month: 12, year: 2026, isConfirmed: true,
    },
  });
  expect(receipt.statusCode).toBe(200);
  const receiptId = receipt.payload?._id || receipt.payload?.payment?._id || receipt.payload?.data?._id;
  return { ...lease, user, invoice, receiptId };
};

describe("receipt reversal entries are not live money", () => {
  it("a reversed deposit receipt no longer counts as deposit collected", async () => {
    const { tenant, company, user, receiptId } = await setup();
    expect((await computeTenantDepositPosition(tenant._id, company._id)).collected).toBe(14000);

    const reversed = await callController(reversePayment, { user, params: { id: String(receiptId) }, body: { reason: "Wrong tenant" } });
    expect(reversed.statusCode).toBe(200);
    expect(await RentPayment.countDocuments({ reversalOf: receiptId })).toBe(1);

    const position = await computeTenantDepositPosition(tenant._id, company._id);
    expect(position.collected).toBe(0);
    expect(position.available).toBe(0);
  });

  it("the reversal entry does not block deleting the invoice the receipt had paid", async () => {
    const { user, invoice, receiptId } = await setup();
    await callController(reversePayment, { user, params: { id: String(receiptId) }, body: { reason: "Wrong invoice" } });

    const result = await callController(deleteTenantInvoice, { user, params: { id: String(invoice._id) }, body: {} })
      .catch((err) => ({ statusCode: err.status, payload: { message: err.message } }));
    expect(result.payload?.message || "").not.toMatch(/has allocated money to this invoice/);
    expect(result.statusCode).toBe(200);
  });
});
