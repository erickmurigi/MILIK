// Approving and paying sale commissions are separate rights (each follows "process" until set), and
// the person who approved a commission can't also pay it out when the company requires a different approver.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleListing from "../models/SaleListing.js";
import SaleCommission from "../models/SaleCommission.js";
import { createDeal } from "./dealsController.js";
import { updateCommissionStatus } from "./commissionsController.js";
import { hasCompanyActionPermission } from "../../../utils/permissionControl.js";

const PAY = { status: "paid", payoutDate: "2026-01-01", payoutMethod: "bank_transfer" };

describe("commission approve / pay rights", () => {
  const userWith = (company, perms) => ({
    _id: "u1", company: company._id, companyAssignments: [{ company: company._id, moduleAccess: { propertySale: "Full access" }, permissions: perms }],
    moduleAccess: { propertySale: "Full access" }, permissions: perms,
  });

  it("approve and payout follow process until set, and can then be split", async () => {
    const company = await createTestCompany({ modules: { propertySale: true } });
    const can = (perms, action) => hasCompanyActionPermission({ user: userWith(company, perms), company, moduleKey: "propertySale", resource: "sale-commissions", action });
    expect(can({ "sale-commissions": { process: true } }, "approve")).toBe(true);
    expect(can({ "sale-commissions": { process: true } }, "payout")).toBe(true);
    expect(can({ "sale-commissions": { process: false } }, "payout")).toBe(false);
    const manager = { "sale-commissions": { process: true, approve: true, payout: false } };
    expect(can(manager, "approve")).toBe(true);
    expect(can(manager, "payout")).toBe(false);
  });

  it("stamps the approver and stops the same person paying when another user exists", async () => {
    const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
    await createTestChartOfAccounts(company._id);
    const approver = await createTestUser({ company });
    const accountant = await createTestUser({ company });
    const business = company._id;
    const as = (user) => (fn, o = {}) => callController(fn, { user, ...o });

    const agent = await SaleAgent.create({ business, agentNumber: "AG-R1", fullName: "Rights Agent", phone: "0711000999", commissionRate: 3 });
    const listing = await SaleListing.create({ business, listingNumber: "L-R1", title: "Plot R1", askingPrice: 1_000_000, unitNumber: "R1" });
    const buyer = await SaleBuyer.create({ business, buyerNumber: "B-R1", fullName: "Buyer R1", phone: "0700000999" });
    const deal = (await as(approver)(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agent: String(agent._id), agreedPrice: 1_000_000 } })).payload;
    const commission = await SaleCommission.findOne({ business, deal: deal._id }).lean();
    const id = String(commission._id);

    const approved = await as(approver)(updateCommissionStatus, { params: { id }, body: { status: "approved" } });
    expect(String(approved.payload.approvedBy?._id || approved.payload.approvedBy)).toBe(String(approver._id));
    expect(approved.payload.approvedAt).toBeTruthy();

    await expect(as(approver)(updateCommissionStatus, { params: { id }, body: PAY })).rejects.toThrow(/different person must pay/);
    const paid = await as(accountant)(updateCommissionStatus, { params: { id }, body: PAY });
    expect(paid.payload.status).toBe("paid");
  });
});
