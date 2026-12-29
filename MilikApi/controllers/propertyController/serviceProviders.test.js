// Coverage for the Service Provider list/delete improvements:
// - getServiceProviders now attaches a per-row `outstanding` balance (invoiced - paid), computed
//   only for the page being returned so it stays cheap regardless of how many providers exist.
// - deleteServiceProvider now refuses to hard-delete a provider that has linked requisitions,
//   vouchers or ledger entries (it would silently orphan those references) — it should be marked
//   inactive instead.
// - create/updateServiceProvider now accept+validate a defaultExpenseAccount (pre-fills, never
//   forces, the GL account on a new requisition/voucher for this vendor) and surface
//   non-blocking duplicateWarnings when a KRA PIN/bank account/paybill/M-Pesa number already
//   belongs to another provider on file — the classic fake-vendor fraud signature.
import { describe, it, expect } from "vitest";
import {
  createServiceProvider,
  updateServiceProvider,
  getServiceProviders,
  deleteServiceProvider,
  getServiceProvider,
  computeVendorApAgingRows,
} from "./serviceProviders.js";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser, createTestProperty, createTestChartOfAccounts } from "../../test/factories.js";
import ServiceProvider from "../../models/ServiceProvider.js";
import ExpenseRequisition from "../../models/ExpenseRequisition.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import ChartOfAccount from "../../models/ChartOfAccount.js";
import PaymentVoucher from "../../models/PaymentVoucher.js";

const setup = async () => {
  const company = await createTestCompany();
  const user = await createTestUser({ company });
  const { property } = await createTestProperty({ company });
  return { company, user, property };
};

const ledgerEntry = (ctx, provider, overrides = {}) => {
  const now = new Date();
  return FinancialLedgerEntry.create({
    business: ctx.company._id,
    serviceProvider: provider._id,
    sourceTransactionType: "expense_requisition",
    sourceTransactionId: String(provider._id),
    transactionDate: now,
    statementPeriodStart: new Date(now.getFullYear(), now.getMonth(), 1),
    statementPeriodEnd: new Date(now.getFullYear(), now.getMonth() + 1, 0),
    category: "EXPENSE_DEDUCTION",
    amount: overrides.debit || overrides.credit || 0,
    direction: overrides.debit ? "debit" : "credit",
    debit: overrides.debit || 0,
    credit: overrides.credit || 0,
    status: "approved",
    metadata: { postingRole: overrides.postingRole },
    ...overrides.extra,
  });
};

describe("service providers — list outstanding balance", () => {
  it("reports zero outstanding for a provider with no ledger activity", async () => {
    const ctx = await setup();
    const provider = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0001", name: "Acme Repairs" });

    const res = await callController(getServiceProviders, { user: ctx.user, query: {} });
    const row = res.payload.data.find((r) => String(r._id) === String(provider._id));
    expect(row.outstanding).toBe(0);
  });

  it("nets invoiced accruals against settlements for the returned page", async () => {
    const ctx = await setup();
    const provider = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0002", name: "Beta Security" });
    await ledgerEntry(ctx, provider, { credit: 5000, postingRole: "ap_invoice_liability" });
    await ledgerEntry(ctx, provider, { debit: 2000, postingRole: "liability_settlement" });

    const res = await callController(getServiceProviders, { user: ctx.user, query: {} });
    const row = res.payload.data.find((r) => String(r._id) === String(provider._id));
    expect(row.outstanding).toBe(3000);
  });
});

describe("service providers — delete guard", () => {
  it("deletes a provider with no linked transactions", async () => {
    const ctx = await setup();
    const provider = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0003", name: "Gamma Cleaning" });

    const res = await callController(deleteServiceProvider, { user: ctx.user, params: { id: String(provider._id) } });
    expect(res.payload.success).toBe(true);
    expect(await ServiceProvider.findById(provider._id)).toBeNull();
  });

  it("refuses to delete a provider with a linked expense requisition", async () => {
    const ctx = await setup();
    const provider = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0004", name: "Delta Legal" });
    await ExpenseRequisition.create({
      business: ctx.company._id,
      requisitionNo: "ERQ0001",
      title: "Legal review",
      amount: 1000,
      property: ctx.property._id,
      serviceProvider: provider._id,
      status: "draft",
      createdBy: ctx.user._id,
      requestedBy: ctx.user._id,
    });

    await expect(
      callController(deleteServiceProvider, { user: ctx.user, params: { id: String(provider._id) } })
    ).rejects.toThrow(/cannot be deleted/i);
    expect(await ServiceProvider.findById(provider._id)).not.toBeNull();
  });

  it("refuses to delete a provider with linked ledger entries", async () => {
    const ctx = await setup();
    const provider = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0005", name: "Epsilon Contractors" });
    await ledgerEntry(ctx, provider, { credit: 1000, postingRole: "ap_invoice_liability" });

    await expect(
      callController(deleteServiceProvider, { user: ctx.user, params: { id: String(provider._id) } })
    ).rejects.toThrow(/cannot be deleted/i);
  });
});

describe("service providers — default expense account", () => {
  it("resolves and stores a valid posting expense account on create, and populates it on list", async () => {
    const ctx = await setup();
    await createTestChartOfAccounts(ctx.company._id);
    const account = await ChartOfAccount.create({
      business: ctx.company._id, code: "5901", name: "Repairs & Maintenance", type: "expense", isPosting: true,
    });

    const created = await callController(createServiceProvider, {
      user: ctx.user,
      body: { name: "Acme Repairs", defaultExpenseAccount: String(account._id) },
    });
    expect(String(created.payload.defaultExpenseAccount)).toBe(String(account._id));

    const listed = await callController(getServiceProviders, { user: ctx.user, query: {} });
    const row = listed.payload.data.find((r) => String(r._id) === String(created.payload._id));
    expect(row.defaultExpenseAccount.name).toBe("Repairs & Maintenance");
  });

  it("silently drops a header (non-postable) account rather than storing an unpostable default", async () => {
    const ctx = await setup();
    await createTestChartOfAccounts(ctx.company._id);
    const header = await ChartOfAccount.create({
      business: ctx.company._id, code: "5900", name: "Operating Expenses", type: "expense", isHeader: true, isPosting: false,
    });

    const created = await callController(createServiceProvider, {
      user: ctx.user,
      body: { name: "Beta Vendor", defaultExpenseAccount: String(header._id) },
    });
    expect(created.payload.defaultExpenseAccount).toBeNull();
  });

  it("updates the default expense account on an existing provider", async () => {
    const ctx = await setup();
    await createTestChartOfAccounts(ctx.company._id);
    const account = await ChartOfAccount.create({
      business: ctx.company._id, code: "5902", name: "Utilities", type: "expense", isPosting: true,
    });
    const provider = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0010", name: "Gamma Utilities" });

    const updated = await callController(updateServiceProvider, {
      user: ctx.user,
      params: { id: String(provider._id) },
      body: { defaultExpenseAccount: String(account._id) },
    });
    expect(String(updated.payload.defaultExpenseAccount)).toBe(String(account._id));
  });
});

describe("service providers — duplicate vendor detection", () => {
  it("flags a new provider whose bank account number matches an existing active provider", async () => {
    const ctx = await setup();
    await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0020", name: "Real Contractor Ltd", accountNumber: "0123456789" });

    const created = await callController(createServiceProvider, {
      user: ctx.user,
      body: { name: "Suspicious New Vendor", accountNumber: "0123456789" },
    });
    expect(created.payload.duplicateWarnings).toHaveLength(1);
    expect(created.payload.duplicateWarnings[0]).toMatchObject({ field: "accountNumber", matchedProviderName: "Real Contractor Ltd" });
  });

  it("flags a KRA PIN collision independently of a bank account collision", async () => {
    const ctx = await setup();
    await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0021", name: "Original Firm", kraPin: "A123456789Z" });

    const created = await callController(createServiceProvider, {
      user: ctx.user,
      body: { name: "Second Trading Name", kraPin: "a123456789z" },
    });
    expect(created.payload.duplicateWarnings).toHaveLength(1);
    expect(created.payload.duplicateWarnings[0].field).toBe("kraPin");
  });

  it("reports no warnings when nothing overlaps", async () => {
    const ctx = await setup();
    await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0022", name: "Unrelated Vendor", accountNumber: "999999" });

    const created = await callController(createServiceProvider, {
      user: ctx.user,
      body: { name: "Clean Vendor", accountNumber: "111111" },
    });
    expect(created.payload.duplicateWarnings).toEqual([]);
  });

  it("does not flag a provider against itself when updating other fields", async () => {
    const ctx = await setup();
    const provider = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0023", name: "Self Match Co", accountNumber: "555555" });

    const updated = await callController(updateServiceProvider, {
      user: ctx.user,
      params: { id: String(provider._id) },
      body: { notes: "updated notes" },
    });
    expect(updated.payload.duplicateWarnings).toEqual([]);
  });
});

describe("service providers — address, credit days and KRA PIN", () => {
  it("saves the address and credit days, clamping credit days to 0-365", async () => {
    const ctx = await setup();
    const created = await callController(createServiceProvider, {
      user: ctx.user,
      body: { name: "Termed Vendor", address: "  Mombasa Rd, Nairobi  ", paymentTermsDays: "30" },
    });
    expect(created.payload.address).toBe("Mombasa Rd, Nairobi");
    expect(created.payload.paymentTermsDays).toBe(30);

    const updated = await callController(updateServiceProvider, {
      user: ctx.user,
      params: { id: String(created.payload._id) },
      body: { paymentTermsDays: 900 },
    });
    expect(updated.payload.paymentTermsDays).toBe(365);

    const cleared = await callController(updateServiceProvider, {
      user: ctx.user,
      params: { id: String(created.payload._id) },
      body: { paymentTermsDays: "abc" },
    });
    expect(cleared.payload.paymentTermsDays).toBe(0);
  });

  it("upper-cases a KRA PIN and refuses a badly formed one", async () => {
    const ctx = await setup();
    const created = await callController(createServiceProvider, { user: ctx.user, body: { name: "Pin Vendor", kraPin: "p051234567b" } });
    expect(created.payload.kraPin).toBe("P051234567B");

    await expect(
      callController(createServiceProvider, { user: ctx.user, body: { name: "Bad Pin", kraPin: "12345" } })
    ).rejects.toThrow(/KRA PIN/);
    await expect(
      callController(updateServiceProvider, { user: ctx.user, params: { id: String(created.payload._id) }, body: { kraPin: "XYZ" } })
    ).rejects.toThrow(/KRA PIN/);
  });

  it("still saves an older record whose odd PIN is sent back unchanged", async () => {
    const ctx = await setup();
    const provider = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0030", name: "Legacy Vendor", kraPin: "N/A" });
    const updated = await callController(updateServiceProvider, {
      user: ctx.user,
      params: { id: String(provider._id) },
      body: { kraPin: "N/A", notes: "kept" },
    });
    expect(updated.payload.notes).toBe("kept");
    expect(updated.payload.kraPin).toBe("N/A");
  });
});

describe("service providers — edit page summary", () => {
  const voucher = (ctx, provider, extra) => PaymentVoucher.create({
    business: ctx.company._id,
    category: "company_operational",
    serviceProvider: provider._id,
    dueDate: new Date(),
    ...extra,
  });

  it("returns the provider with what we owe, open vouchers and the last payment net of WHT", async () => {
    const ctx = await setup();
    const provider = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0040", name: "Summary Vendor" });
    const other = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0041", name: "Other Vendor" });
    await ledgerEntry(ctx, provider, { credit: 9000, postingRole: "ap_invoice_liability" });
    await ledgerEntry(ctx, provider, { debit: 4000, postingRole: "liability_settlement" });
    await voucher(ctx, provider, { voucherNo: "PV0001", amount: 1000, status: "draft" });
    await voucher(ctx, provider, { voucherNo: "PV0002", amount: 2500, status: "approved" });
    await voucher(ctx, provider, { voucherNo: "PV0003", amount: 3000, status: "paid", paidDate: new Date("2026-01-10") });
    await voucher(ctx, provider, { voucherNo: "PV0004", amount: 4000, whtAmount: 200, whtNetAmount: 3800, status: "paid", paidDate: new Date("2026-02-10") });
    await voucher(ctx, provider, { voucherNo: "PV0005", amount: 7000, status: "reversed" });
    await voucher(ctx, other, { voucherNo: "PV0006", amount: 9999, status: "draft" });

    const res = await callController(getServiceProvider, { user: ctx.user, params: { id: String(provider._id) } });
    expect(res.payload.data.name).toBe("Summary Vendor");
    expect(res.payload.summary.owed).toBe(5000);
    expect(res.payload.summary.openVouchers).toEqual({ count: 2, amount: 3500 });
    expect(res.payload.summary.lastPayment).toMatchObject({ voucherNo: "PV0004", amount: 3800 });
  });

  it("does not return another company's provider", async () => {
    const ctx = await setup();
    const otherCompany = await createTestCompany();
    const foreign = await ServiceProvider.create({ business: otherCompany._id, providerCode: "SP0042", name: "Foreign Vendor" });
    await expect(
      callController(getServiceProvider, { user: ctx.user, params: { id: String(foreign._id) } })
    ).rejects.toThrow(/not found/i);
  });
});

describe("service providers — credit days in AP aging", () => {
  it("ages a bill from its posting date plus the provider's credit days", async () => {
    const ctx = await setup();
    const termed = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0050", name: "Thirty Days Ltd", paymentTermsDays: 30 });
    const cash = await ServiceProvider.create({ business: ctx.company._id, providerCode: "SP0051", name: "Cash Vendor" });
    const posted = new Date(Date.now() - 45 * 86_400_000);
    await ledgerEntry(ctx, termed, { credit: 1000, postingRole: "ap_invoice_liability", extra: { transactionDate: posted } });
    await ledgerEntry(ctx, cash, { credit: 1000, postingRole: "ap_invoice_liability", extra: { transactionDate: posted } });

    const { rows } = await computeVendorApAgingRows(ctx.company._id);
    const termedRow = rows.find((r) => String(r.serviceProviderId) === String(termed._id));
    const cashRow = rows.find((r) => String(r.serviceProviderId) === String(cash._id));
    expect(termedRow.bucket).toBe("d1_30");
    expect(termedRow.daysOverdue).toBeGreaterThanOrEqual(14);
    expect(termedRow.daysOverdue).toBeLessThanOrEqual(16);
    expect(cashRow.bucket).toBe("d31_60");
  });
});
