// The "approver must be a different person" rule can be switched per document; a document with no
// choice saved follows the company-wide setting (ON by default).
import { describe, it, expect } from "vitest";
import { enforceDifferentApprover, differentApproverEnforcedByDocument, approvalDocumentKey, APPROVAL_DOCUMENTS } from "./approvalControls.js";
import { updateExpenseApprovalSettings } from "../controllers/propertyController/companySettings.js";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestUser, createTestCompanySettings } from "../test/factories.js";
import AuditLog from "../models/AuditLog.js";

const setup = async () => {
  const company = await createTestCompany();
  await createTestCompanySettings({ company });
  const preparer = await createTestUser({ company });
  await createTestUser({ company });
  const save = (body) => callController(updateExpenseApprovalSettings, {
    user: { ...preparer, setupAccess: true }, params: { businessId: String(company._id) }, body,
  });
  const selfApprove = (documentLabel) => enforceDifferentApprover({
    companyId: company._id, approverId: preparer.id, preparerIds: [preparer.id], documentLabel,
  });
  return { company, save, selfApprove };
};

describe("per-document different-approver rule", () => {
  it("maps every label the controllers use to a document", () => {
    expect(approvalDocumentKey("commission")).toBe("commission_payout");
    expect(approvalDocumentKey("payment voucher")).toBe("payment_voucher");
    expect(new Set(APPROVAL_DOCUMENTS.map((d) => d.key)).size).toBe(APPROVAL_DOCUMENTS.length);
  });

  it("switches off one document only, and logs the change", async () => {
    const { company, save, selfApprove } = await setup();
    await expect(selfApprove("commission")).rejects.toMatchObject({ status: 403 });

    const res = await save({ differentApproverByDocument: { commission_payout: false } });
    expect(res.payload.approvalDocuments.find((d) => d.key === "commission_payout").differentApprover).toBe(false);
    expect(res.payload.differentApproverEnforcedFor).toMatchObject({ commission_payout: false, payment_voucher: true });

    await expect(selfApprove("commission")).resolves.toMatchObject({ selfApproved: false });
    await expect(selfApprove("payment voucher")).rejects.toMatchObject({ status: 403 });

    const log = await AuditLog.findOne({ company: company._id, action: "settings.approvals.update" }).lean();
    expect(log.message).toMatch(/Commission payouts .* OFF/);
  });

  it("the company switch is the master: off turns every document off, and ticks are remembered", async () => {
    const { save, selfApprove } = await setup();
    await save({ differentApproverByDocument: { payroll: false } });
    const off = await save({ requireDifferentApprover: false });
    expect(Object.values(off.payload.differentApproverEnforcedFor).every((v) => v === false)).toBe(true);
    await expect(selfApprove("payment voucher")).resolves.toMatchObject({ selfApproved: false });

    const on = await save({ requireDifferentApprover: true });
    expect(on.payload.approvalDocuments.find((d) => d.key === "payroll").differentApprover).toBe(false);
    await expect(selfApprove("payroll")).resolves.toMatchObject({ selfApproved: false });
    await expect(selfApprove("payment voucher")).rejects.toMatchObject({ status: 403 });
  });

  it("rejects unknown documents and non-boolean values", async () => {
    const { save } = await setup();
    await expect(save({ differentApproverByDocument: { nonsense: true } })).rejects.toThrow(/Unknown approval document/);
    await expect(save({ differentApproverByDocument: { payroll: "yes" } })).rejects.toThrow(/true or false/);
  });

  it("is off for every document in a one-user company", async () => {
    const company = await createTestCompany();
    await createTestUser({ company });
    const map = await differentApproverEnforcedByDocument(company._id);
    expect(Object.values(map).every((v) => v === false)).toBe(true);
  });
});
