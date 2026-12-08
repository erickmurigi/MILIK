// Maker-checker: the person who prepared a money document cannot also approve it (company setting
// requireDifferentApprover, ON by default). Admins are not exempt; a single-user company is, and
// that self-approval is audited with metadata.selfApproved = true.
import { describe, it, expect } from "vitest";
import { enforceDifferentApprover, isDifferentApproverEnforced } from "./approvalControls.js";
import { createPaymentVoucher, updatePaymentVoucherStatus } from "../controllers/propertyController/paymentVoucher.js";
import { createExpenseRequisition, updateExpenseRequisitionStatus } from "../controllers/propertyController/expenseRequisition.js";
import { updateExpenseApprovalSettings } from "../controllers/propertyController/companySettings.js";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser, createTestCompanySettings, createTestProperty } from "../test/factories.js";
import { getAccountByCode } from "../test/factories.financial.js";
import AuditLog from "../models/AuditLog.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import PaymentVoucher from "../models/PaymentVoucher.js";

const twoUserCompany = async ({ settings } = {}) => {
  const company = await createTestCompany();
  if (settings) await createTestCompanySettings({ company, ...settings });
  const preparer = await createTestUser({ company });
  const approver = await createTestUser({ company });
  return { company, preparer, approver };
};

describe("enforceDifferentApprover (helper)", () => {
  it("blocks the preparer from approving their own document", async () => {
    const { company, preparer } = await twoUserCompany();
    await expect(enforceDifferentApprover({
      companyId: company._id, approverId: preparer.id, preparerIds: [preparer.id], documentLabel: "payment voucher",
    })).rejects.toMatchObject({ status: 403, message: "You prepared this payment voucher, so a different person must approve it." });
  });

  it("allows a different person to approve", async () => {
    const { company, preparer, approver } = await twoUserCompany();
    const result = await enforceDifferentApprover({
      companyId: company._id, approverId: approver.id, preparerIds: [preparer.id], documentLabel: "payment voucher",
    });
    expect(result.selfApproved).toBe(false);
  });

  it("allows self-approval when the company has turned the setting off", async () => {
    const { company, preparer } = await twoUserCompany({ settings: { requireDifferentApprover: false } });
    const result = await enforceDifferentApprover({
      companyId: company._id, approverId: preparer.id, preparerIds: [preparer.id], documentLabel: "payment voucher",
    });
    expect(result.selfApproved).toBe(false);
    expect(await isDifferentApproverEnforced(company._id)).toBe(false);
  });

  it("allows a single-user company to self-approve and audits it with selfApproved: true", async () => {
    const company = await createTestCompany();
    const only = await createTestUser({ company });
    // Milik's own accounts and inactive users don't count as a second person
    await createTestUser({ company, isSystemAuditUser: true });
    await createTestUser({ company, isActive: false });

    const result = await enforceDifferentApprover({
      companyId: company._id, approverId: only.id, preparerIds: [only.id], documentLabel: "payment voucher",
      targetType: "PaymentVoucher", targetName: "PV-1",
    });
    expect(result.selfApproved).toBe(true);
    expect(await isDifferentApproverEnforced(company._id)).toBe(false);

    await result.record();
    const log = await AuditLog.findOne({ company: company._id, action: "finance.approval.self_approved" }).lean();
    expect(log.metadata.selfApproved).toBe(true);
    expect(log.targetName).toBe("PV-1");
  });

  it("still blocks a company admin (no admin bypass)", async () => {
    const company = await createTestCompany();
    const admin = await createTestUser({ company, adminAccess: true, setupAccess: true, companySetupAccess: true });
    await createTestUser({ company });
    await expect(enforceDifferentApprover({
      req: { user: admin }, companyId: company._id, approverId: admin.id, preparerIds: [admin.id], documentLabel: "journal entry",
    })).rejects.toMatchObject({ status: 403 });
    expect(await isDifferentApproverEnforced(company._id)).toBe(true);
  });

  it("matches by email when there is no user link (leave applications)", async () => {
    const { company, approver } = await twoUserCompany();
    await expect(enforceDifferentApprover({
      companyId: company._id, approverId: approver.id, approverEmail: "Boss@Example.com", preparerEmails: ["boss@example.com"],
      documentLabel: "leave application", message: "This is your own leave application, so a different person must approve it.",
    })).rejects.toMatchObject({ status: 403, message: "This is your own leave application, so a different person must approve it." });
  });

  it("allows documents with no recorded preparer (saved before the field existed)", async () => {
    const { company, approver } = await twoUserCompany();
    const result = await enforceDifferentApprover({ companyId: company._id, approverId: approver.id, preparerIds: [null, undefined] });
    expect(result.selfApproved).toBe(false);
  });
});

describe("maker-checker on payment vouchers", () => {
  const voucherBody = async (company, overrides = {}) => ({
    category: "company_operational",
    debitAccount: String((await getAccountByCode(company._id, "5200"))._id),
    liabilityAccount: String((await getAccountByCode(company._id, "2120"))._id),
    settlementAccount: String((await getAccountByCode(company._id, "1100"))._id),
    amount: 1500,
    dueDate: new Date(),
    narration: "Maker-checker test",
    ...overrides,
  });

  it("records the preparer, blocks them approving it, and lets someone else approve", async () => {
    const { company, preparer, approver } = await twoUserCompany();
    await createTestChartOfAccounts(company._id);

    const created = await callController(createPaymentVoucher, { user: preparer, body: await voucherBody(company, { status: "draft" }) });
    expect(String(created.payload.createdBy)).toBe(preparer.id);

    await expect(callController(updatePaymentVoucherStatus, {
      user: preparer, params: { id: created.payload._id }, body: { status: "approved" },
    })).rejects.toMatchObject({ status: 403, message: "You prepared this payment voucher, so a different person must approve it." });
    // paying a draft approves it on the way, so that is blocked too
    await expect(callController(updatePaymentVoucherStatus, {
      user: preparer, params: { id: created.payload._id }, body: { status: "paid" },
    })).rejects.toMatchObject({ status: 403 });
    expect((await PaymentVoucher.findById(created.payload._id).lean()).status).toBe("draft");

    const approved = await callController(updatePaymentVoucherStatus, {
      user: approver, params: { id: created.payload._id }, body: { status: "approved" },
    });
    expect(approved.payload.status).toBe("approved");
    expect(String(approved.payload.approvedBy?._id || approved.payload.approvedBy)).toBe(approver.id);

    // approving again never replaces the original approver
    await expect(callController(updatePaymentVoucherStatus, {
      user: preparer, params: { id: created.payload._id }, body: { status: "approved" },
    })).rejects.toMatchObject({ status: 400, message: "This voucher is already approved." });
    expect(String((await PaymentVoucher.findById(created.payload._id).lean()).approvedBy)).toBe(approver.id);
  });

  it("blocks saving a new voucher straight as paid when someone else could approve it", async () => {
    const { company, preparer } = await twoUserCompany();
    await createTestChartOfAccounts(company._id);
    await expect(callController(createPaymentVoucher, {
      user: preparer, body: await voucherBody(company, { status: "paid", paidDate: new Date() }),
    })).rejects.toMatchObject({ status: 403 });
    expect(await PaymentVoucher.countDocuments({ business: company._id })).toBe(0);
  });

  it("lets a single-user company save straight as paid, auditing selfApproved", async () => {
    const company = await createTestCompany();
    await createTestChartOfAccounts(company._id);
    const only = await createTestUser({ company });
    const created = await callController(createPaymentVoucher, {
      user: only, body: await voucherBody(company, { status: "paid", paidDate: new Date() }),
    });
    expect(created.payload.status).toBe("paid");
    const log = await AuditLog.findOne({ company: company._id, action: "finance.approval.self_approved" }).lean();
    expect(log.metadata.selfApproved).toBe(true);
    expect(log.targetId).toBe(String(created.payload._id));
  });

  it("allows the preparer to approve when the setting is off", async () => {
    const { company, preparer } = await twoUserCompany({ settings: { requireDifferentApprover: false } });
    await createTestChartOfAccounts(company._id);
    const created = await callController(createPaymentVoucher, { user: preparer, body: await voucherBody(company, { status: "draft" }) });
    const approved = await callController(updatePaymentVoucherStatus, {
      user: preparer, params: { id: created.payload._id }, body: { status: "approved" },
    });
    expect(approved.payload.status).toBe("approved");
  });
});

describe("maker-checker on expense requisitions", () => {
  it("blocks the requester (an admin) and allows a different approver", async () => {
    const { company, preparer, approver } = await twoUserCompany();
    await createTestChartOfAccounts(company._id);
    const { property } = await createTestProperty({ company });
    const expenseAccount = await ChartOfAccount.create({ business: company._id, code: "5903", name: "Repairs", type: "expense", isPosting: true });
    const created = await callController(createExpenseRequisition, {
      user: preparer,
      body: { title: "Gate repair", property: String(property._id), amount: 2500, expenseAccount: String(expenseAccount._id), status: "submitted" },
    });

    expect(preparer.adminAccess).toBe(true);
    await expect(callController(updateExpenseRequisitionStatus, {
      user: preparer, params: { id: created.payload._id }, body: { status: "approved" },
    })).rejects.toMatchObject({ status: 403, message: "You prepared this expense requisition, so a different person must approve it." });

    const approved = await callController(updateExpenseRequisitionStatus, {
      user: approver, params: { id: created.payload._id }, body: { status: "approved" },
    });
    expect(approved.payload.status).toBe("approved");
  });
});

describe("requireDifferentApprover setting", () => {
  it("defaults ON, can be turned off, and the change is audited", async () => {
    const { company, preparer } = await twoUserCompany();
    expect(await isDifferentApproverEnforced(company._id)).toBe(true);

    const res = await callController(updateExpenseApprovalSettings, {
      user: { ...preparer, setupAccess: true }, params: { businessId: String(company._id) }, body: { requireDifferentApprover: false },
    });
    expect(res.payload.requireDifferentApprover).toBe(false);
    expect(res.payload.differentApproverEnforced).toBe(false);

    const log = await AuditLog.findOne({ company: company._id, action: "settings.approvals.update" }).lean();
    expect(log.metadata.requireDifferentApprover).toBe(false);
    expect(log.changes[0]).toMatchObject({ field: "requireDifferentApprover", from: true, to: false });
  });

  it("rejects a non-boolean value", async () => {
    const { company, preparer } = await twoUserCompany();
    await expect(callController(updateExpenseApprovalSettings, {
      user: { ...preparer, setupAccess: true }, params: { businessId: String(company._id) }, body: { requireDifferentApprover: "no" },
    })).rejects.toMatchObject({ status: 400 });
  });
});
