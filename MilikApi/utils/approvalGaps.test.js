// The approval gaps closed after maker-checker: journals can't skip approval at posting, editing an
// approved journal or Car Wash expense voids the approval, and approving Car Wash expenses has its
// own right (which follows "update" until an admin sets it).
import { describe, it, expect } from "vitest";
import { createJournalEntry, updateJournalEntry, postJournalEntry, submitJournalForReview, approveJournalEntry } from "../controllers/propertyController/journalEntries.js";
import { createExpense, updateExpense, updateExpenseStatus } from "../modules/carwash/controllers/expensesController.js";
import { hasCompanyActionPermission } from "./permissionControl.js";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser, createTestCompanySettings } from "../test/factories.js";
import { getAccountByCode } from "../test/factories.financial.js";
import JournalEntry from "../models/JournalEntry.js";
import CarWashExpense from "../modules/carwash/models/CarWashExpense.js";

const journalCompany = async (settings) => {
  const company = await createTestCompany();
  await createTestChartOfAccounts(company._id);
  if (settings) await createTestCompanySettings({ company, ...settings });
  const preparer = await createTestUser({ company });
  const approver = await createTestUser({ company });
  const debit = await getAccountByCode(company._id, "5100");
  const credit = await getAccountByCode(company._id, "1100");
  const draft = await callController(createJournalEntry, {
    user: preparer,
    body: { journalType: "company_journal", debitAccount: String(debit._id), creditAccount: String(credit._id), amount: 5000, date: new Date(), narration: "Gap test" },
  });
  return { company, preparer, approver, journalId: draft.payload._id };
};

describe("journal approval at posting", () => {
  it("blocks posting a journal that is waiting for approval", async () => {
    const { preparer, journalId } = await journalCompany();
    await callController(submitJournalForReview, { user: preparer, params: { id: journalId } });
    await expect(callController(postJournalEntry, { user: preparer, params: { id: journalId } }))
      .rejects.toMatchObject({ status: 400, message: expect.stringMatching(/waiting for approval/) });
  });

  it("with requireJournalApproval on, blocks an unapproved journal and posts an approved one", async () => {
    const { preparer, approver, journalId } = await journalCompany({ requireJournalApproval: true });
    await expect(callController(postJournalEntry, { user: preparer, params: { id: journalId } }))
      .rejects.toMatchObject({ status: 400, message: expect.stringMatching(/must be approved/) });

    await callController(submitJournalForReview, { user: preparer, params: { id: journalId } });
    await callController(approveJournalEntry, { user: approver, params: { id: journalId } });
    const posted = await callController(postJournalEntry, { user: preparer, params: { id: journalId } });
    expect(posted.payload.status).toBe("posted");
  });

  it("editing an approved journal sends it back to an ordinary draft", async () => {
    const { preparer, approver, journalId } = await journalCompany();
    await callController(submitJournalForReview, { user: preparer, params: { id: journalId } });
    await callController(approveJournalEntry, { user: approver, params: { id: journalId } });
    await callController(updateJournalEntry, { user: preparer, params: { id: journalId }, body: { amount: 9000, narration: "Changed" } });
    const after = await JournalEntry.findById(journalId).lean();
    expect(after.approvalStatus).toBe("not_required");
    expect(after.approvedByUser).toBeFalsy();
  });
});

describe("Car Wash expense approval", () => {
  const setup = async () => {
    const company = await createTestCompany({ modules: { carwash: true } });
    await createTestChartOfAccounts(company._id);
    const preparer = await createTestUser({ company });
    const approver = await createTestUser({ company });
    const companyContext = { _id: company._id, modules: { carwash: true, accounts: true } };
    const asLimited = (u, permissions) => ({ ...u, adminAccess: false, moduleAccess: { carwash: "View only" }, permissions });
    return { company, preparer, approver, companyContext, asLimited };
  };

  it("approve follows update until it is set, and an explicit 'no' wins", () => {
    const company = { _id: "507f1f77bcf86cd799439011", modules: { carwash: true } };
    const base = { _id: "u1", company: company._id, adminAccess: false, moduleAccess: { carwash: "View only" } };
    const can = (permissions) => hasCompanyActionPermission({ user: { ...base, permissions }, company, moduleKey: "carwash", resource: "carwash-expenses", action: "approve" });
    expect(can({ "carwash-expenses": { update: true } })).toBe(true);
    expect(can({ "carwash-expenses": { update: true, approve: false } })).toBe(false);
    expect(can({ "carwash-expenses": { approve: true } })).toBe(true);
    expect(can({})).toBe(false);
  });

  it("refuses to approve for someone without the approve right", async () => {
    const { preparer, approver, companyContext, asLimited } = await setup();
    const draft = await callController(createExpense, {
      user: preparer, companyContext, body: { amount: 1200, category: "Fuel", method: "cash", status: "draft" },
    });
    const limited = asLimited(approver, { "carwash-expenses": { view: true, update: true, approve: false } });
    await expect(callController(updateExpenseStatus, { user: limited, companyContext, params: { id: draft.payload.data._id }, body: { status: "approved" } }))
      .rejects.toMatchObject({ status: 403 });
    await expect(callController(createExpense, { user: limited, companyContext, body: { amount: 500, category: "Fuel", method: "cash", status: "approved" } }))
      .rejects.toMatchObject({ status: 403 });
  });

  it("editing an approved expense puts it back to draft", async () => {
    const { preparer, approver, companyContext } = await setup();
    const draft = await callController(createExpense, {
      user: preparer, companyContext, body: { amount: 1200, category: "Fuel", method: "cash", status: "draft" },
    });
    await callController(updateExpenseStatus, { user: approver, companyContext, params: { id: draft.payload.data._id }, body: { status: "approved" } });
    expect((await CarWashExpense.findById(draft.payload.data._id).lean()).status).toBe("approved");

    await callController(updateExpense, { user: preparer, companyContext, params: { id: draft.payload.data._id }, body: { amount: 1500 } });
    const after = await CarWashExpense.findById(draft.payload.data._id).lean();
    expect(after.status).toBe("draft");
    expect(after.approvedBy).toBeFalsy();
  });
});
