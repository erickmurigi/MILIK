// outstandingRecoverableExpenseVouchersByOwner (batched) must return, per owner, exactly the list the
// per-owner call returns — same vouchers, oldest-due-first, net of recharge remittances, fully recovered
// ones dropped.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import { getAccountByCode } from "../../../test/factories.financial.js";
import SaleAdvocate from "../models/SaleAdvocate.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleProject from "../models/SaleProject.js";
import { createPaymentVoucher } from "../../../controllers/propertyController/paymentVoucher.js";
import { createRechargeRemittance } from "../controllers/rechargeRemittancesController.js";
import { outstandingRecoverableExpenseVouchers, outstandingRecoverableExpenseVouchersByOwner } from "./recoverableExpense.js";

describe("outstandingRecoverableExpenseVouchersByOwner", () => {
  it("matches the per-owner lists", async () => {
    const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
    await createTestChartOfAccounts(company._id);
    const user = await createTestUser({ company });
    const business = company._id;
    const call = (fn, opts = {}) => callController(fn, { user, ...opts });
    const advocate = await SaleAdvocate.create({ business, advocateNumber: "ADV-B1", fullName: "Batch Advocate", phone: "0733999001" });
    const ownerA = await SaleOwner.create({ business, ownerNumber: "OWN-B1", fullName: "Owner A", phone: "0722999001" });
    const ownerB = await SaleOwner.create({ business, ownerNumber: "OWN-B2", fullName: "Owner B", phone: "0722999002" });
    const ownerC = await SaleOwner.create({ business, ownerNumber: "OWN-B3", fullName: "Owner C", phone: "0722999003" });
    await SaleProject.create({ business, projectNumber: "PRJ-B1", name: "Estate B1", owner: ownerA._id, assignedAdvocate: advocate._id });
    const liabilityAccount = await getAccountByCode(business, "2120");
    const voucher = async (owner, amount, dueDate) =>
      (await call(createPaymentVoucher, {
        body: { category: "sale_owner_expense", saleOwner: String(owner._id), liabilityAccount: String(liabilityAccount._id), amount, dueDate, status: "approved" },
      })).payload;

    const a1 = await voucher(ownerA, 10_000, "2026-03-01");
    const a2 = await voucher(ownerA, 5_000, "2026-01-01");
    const a3 = await voucher(ownerA, 2_000, "2026-02-01");
    await voucher(ownerB, 7_000, "2026-02-15");
    await call(createRechargeRemittance, {
      body: { advocate: String(advocate._id), owner: String(ownerA._id), source: "direct", allocations: [{ voucher: String(a1._id), amount: 4_000 }, { voucher: String(a3._id), amount: 2_000 }] },
    });

    const batch = await outstandingRecoverableExpenseVouchersByOwner(business, [ownerA._id, ownerB._id, ownerC._id]);
    expect(batch.get(String(ownerA._id)).map((v) => [String(v.voucherId), v.outstanding])).toEqual([
      [String(a2._id), 5_000], [String(a1._id), 6_000],
    ]);
    expect(batch.get(String(ownerB._id)).map((v) => v.outstanding)).toEqual([7_000]);
    expect(batch.get(String(ownerC._id))).toEqual([]);
    for (const owner of [ownerA, ownerB, ownerC]) {
      expect(await outstandingRecoverableExpenseVouchers(business, owner._id)).toEqual(batch.get(String(owner._id)));
    }
  });
});
