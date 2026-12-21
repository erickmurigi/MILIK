// dealAdvocateTrustBalances (batched) must give every deal exactly the figure the per-deal call gives —
// covering every disbursement shape at once: trust-sourced commission tranche, legacy single-deal owner
// payout (with CGT), combined multi-deal payout, cancelled payout, and an agency commission payout.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { createTestCompany } from "../../../test/factories.js";
import SalePayment from "../models/SalePayment.js";
import SaleCommission from "../models/SaleCommission.js";
import SaleOwnerPayout from "../models/SaleOwnerPayout.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleOwnerCommission from "../models/SaleOwnerCommission.js";
import SaleAgencyCommissionPayout from "../models/SaleAgencyCommissionPayout.js";
import SaleAdvocateRechargeRemittance from "../models/SaleAdvocateRechargeRemittance.js";
import { dealAdvocateTrustBalance, dealAdvocateTrustBalances } from "./dealProgress.js";

const oid = () => new mongoose.Types.ObjectId();
let seq = 0;

describe("dealAdvocateTrustBalances", () => {
  it("matches the per-deal balance for every deal across all disbursement shapes", async () => {
    const business = (await createTestCompany({ modules: { propertySale: true } }))._id;
    const [dealA, dealB, dealC, dealD] = [oid(), oid(), oid(), oid()];
    const pay = (deal, amount, extra = {}) => SalePayment.create({ business, paymentNumber: `BP-${++seq}`, deal, amount, paymentType: "installment", collectionMethod: "advocate_trust", status: "paid", ...extra });
    await pay(dealA, 300_000);
    await pay(dealA, 1_000, { collectionMethod: "direct" }); // not trust money
    await pay(dealB, 200_000);
    await pay(dealC, 150_000);

    await SaleCommission.create({
      business, commissionNumber: `BC-${++seq}`, deal: dealA, agent: oid(), saleAmount: 1_000_000, commissionRate: 2,
      commissionAmount: 20_000, status: "paid", paidOutAmount: 20_000,
      payouts: [
        { amount: 12_000, method: "bank_transfer", date: new Date(), source: "advocate_trust" },
        { amount: 8_000, method: "bank_transfer", date: new Date(), source: "company_cashbook" },
      ],
    });

    const owner = await SaleOwner.create({ business, ownerNumber: `BO-${++seq}`, fullName: "Batch Owner" });
    await SaleOwnerPayout.create({ business, payoutNumber: `BOP-${++seq}`, owner: owner._id, deal: dealA, amount: 40_000, cgtAmount: 5_000, source: "advocate_trust" });
    await SaleOwnerPayout.create({
      business, payoutNumber: `BOP-${++seq}`, owner: owner._id, amount: 110_000, source: "advocate_trust",
      allocations: [{ deal: dealA, amount: 60_000 }, { deal: dealB, amount: 50_000 }],
    });
    await SaleOwnerPayout.create({
      business, payoutNumber: `BOP-${++seq}`, owner: owner._id, amount: 30_000, source: "advocate_trust", status: "cancelled",
      allocations: [{ deal: dealC, amount: 30_000 }],
    });

    const oc = await SaleOwnerCommission.create({
      business, commissionNumber: `BAC-${++seq}`, deal: dealC, owner: owner._id, saleAmount: 1_000_000, commissionRate: 5, commissionAmount: 50_000,
    });
    await SaleAgencyCommissionPayout.create({
      business, payoutNumber: `BAP-${++seq}`, advocate: oid(), amount: 25_000, date: new Date(), method: "bank_transfer",
      allocations: [{ ownerCommission: oc._id, amount: 25_000 }],
    });

    // Expense recharges repaid out of the owner's trust count; "direct" ones and cancelled ones don't
    const recharge = (deal, amount, extra = {}) => SaleAdvocateRechargeRemittance.create({
      business, remittanceNumber: `BRG-${++seq}`, advocate: oid(), owner: owner._id, amount, deal, source: "owner_trust", ...extra,
    });
    await recharge(dealB, 7_000);
    await recharge(dealB, 9_000, { source: "direct" });
    await recharge(dealB, 4_000, { status: "cancelled" });

    const zero = { paidAgents: 0, paidOwner: 0, paidAgency: 0, paidExpenses: 0 };
    const batch = await dealAdvocateTrustBalances(business, [dealA, dealB, dealC, dealD]);
    expect(batch.get(String(dealA))).toEqual({ ...zero, collected: 300_000, disbursed: 12_000 + 45_000 + 60_000, available: 300_000 - 117_000, paidAgents: 12_000, paidOwner: 105_000 });
    expect(batch.get(String(dealB))).toEqual({ ...zero, collected: 200_000, disbursed: 57_000, available: 143_000, paidOwner: 50_000, paidExpenses: 7_000 });
    expect(batch.get(String(dealC))).toEqual({ ...zero, collected: 150_000, disbursed: 25_000, available: 125_000, paidAgency: 25_000 });
    expect(batch.get(String(dealD))).toEqual({ ...zero, collected: 0, disbursed: 0, available: 0 });
    for (const deal of [dealA, dealB, dealC, dealD]) {
      expect(await dealAdvocateTrustBalance(business, deal)).toEqual(batch.get(String(deal)));
    }
  });
});
