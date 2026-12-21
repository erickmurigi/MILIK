// Project "how it sells" + "who collects the money": validation, lock once deals/payments exist, and the
// payment default/override rule that follows from it (services/projectMode.js).
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import { getAccountByCode } from "../../../test/factories.financial.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleAdvocate from "../models/SaleAdvocate.js";
import SaleOwner from "../models/SaleOwner.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleListing from "../models/SaleListing.js";
import { createProject, updateProject } from "./projectsController.js";
import { createDeal } from "./dealsController.js";
import { createPayment } from "./paymentsController.js";
import { effectiveSalesMode } from "../services/projectMode.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  const n = ++seq;
  const agent = await SaleAgent.create({ business, agentNumber: `AG-${n}`, fullName: "Agent", phone: `0711${n}`, commissionRate: 0 });
  const advocate = await SaleAdvocate.create({ business, advocateNumber: `ADV-${n}`, fullName: "Advocate", phone: `0733${n}` });
  const owner = await SaleOwner.create({ business, ownerNumber: `OWN-${n}`, fullName: "Owner", phone: `0722${n}` });
  const cashbook = await getAccountByCode(business, "1100");
  const makeDeal = async (project) => {
    const m = ++seq;
    const listing = await SaleListing.create({ business, listingNumber: `L-${m}`, title: `Plot ${m}`, askingPrice: 1_000_000, project: project._id, unitNumber: `U${m}` });
    const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${m}`, fullName: `Buyer ${m}`, phone: `0700${m}` });
    return (await call(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agent: String(agent._id), agreedPrice: 1_000_000 } })).payload;
  };
  return { business, call, advocate, owner, cashbook, makeDeal };
};

describe("project sales mode + money collector", () => {
  it("validates the combinations", async () => {
    const { call, advocate, owner } = await setup();
    await expect(call(createProject, { body: { name: `A${++seq}`, salesMode: "agency" } })).rejects.toThrow(/needs the owner/);
    await expect(call(createProject, { body: { name: `B${++seq}`, salesMode: "own", owner: String(owner._id) } })).rejects.toThrow(/can't have an owner/);
    await expect(call(createProject, { body: { name: `C${++seq}`, salesMode: "own", moneyCollectedBy: "advocate" } })).rejects.toThrow(/advocate who collects/);

    const ok = await call(createProject, { body: { name: `D${++seq}`, salesMode: "agency", owner: String(owner._id), moneyCollectedBy: "advocate", assignedAdvocate: String(advocate._id) } });
    expect(ok.statusCode).toBe(201);
    expect(ok.payload.collectionMode).toBe("full_price");

    const dep = await call(createProject, { body: { name: `E${++seq}`, salesMode: "deposit_only", owner: String(owner._id), moneyCollectedBy: "advocate" } });
    expect(dep.payload).toMatchObject({ collectionMode: "deposit_only", moneyCollectedBy: null });
  });

  it("derives the mode for projects saved before it existed", () => {
    expect(effectiveSalesMode({ owner: null })).toBe("own");
    expect(effectiveSalesMode({ owner: "x" })).toBe("agency");
    expect(effectiveSalesMode({ owner: "x", collectionMode: "deposit_only" })).toBe("deposit_only");
  });

  it("locks the mode once the project has a deal, and the collector once it has a payment", async () => {
    const { call, advocate, owner, cashbook, makeDeal } = await setup();
    const project = (await call(createProject, { body: { name: `F${++seq}`, salesMode: "agency", owner: String(owner._id), moneyCollectedBy: "advocate", assignedAdvocate: String(advocate._id) } })).payload;
    const deal = await makeDeal(project);

    await expect(call(updateProject, { params: { id: String(project._id) }, body: { salesMode: "deposit_only" } })).rejects.toThrow(/already has deals/);
    // Collector can still change before any money
    expect((await call(updateProject, { params: { id: String(project._id) }, body: { moneyCollectedBy: "company" } })).statusCode).toBe(200);

    await call(createPayment, { body: { deal: String(deal._id), amount: 1_000, paymentType: "installment", cashbook: String(cashbook._id) } });
    await expect(call(updateProject, { params: { id: String(project._id) }, body: { moneyCollectedBy: "advocate" } })).rejects.toThrow(/already has buyer payments/);
    // Unrelated edits still save
    expect((await call(updateProject, { params: { id: String(project._id) }, body: { description: "x" } })).statusCode).toBe(200);
  });

  it("payments default to the project's collector; going against it needs a reason", async () => {
    const { call, advocate, owner, cashbook, makeDeal } = await setup();
    const project = (await call(createProject, { body: { name: `G${++seq}`, salesMode: "agency", owner: String(owner._id), moneyCollectedBy: "advocate", assignedAdvocate: String(advocate._id) } })).payload;
    const deal = await makeDeal(project);

    const def = await call(createPayment, { body: { deal: String(deal._id), amount: 1_000, paymentType: "installment", cashbook: String(cashbook._id) } });
    expect(def.payload.collectionMethod).toBe("advocate_trust");
    expect(String(def.payload.advocate?._id || def.payload.advocate)).toBe(String(advocate._id));

    await expect(call(createPayment, { body: { deal: String(deal._id), amount: 1_000, paymentType: "installment", collectionMethod: "direct", cashbook: String(cashbook._id) } }))
      .rejects.toThrow(/give a reason/);
    const over = await call(createPayment, { body: { deal: String(deal._id), amount: 1_000, paymentType: "installment", collectionMethod: "direct", collectionOverrideReason: "Buyer paid at our office by mistake", cashbook: String(cashbook._id) } });
    expect(over.payload).toMatchObject({ collectionMethod: "direct", collectionOverrideReason: "Buyer paid at our office by mistake" });
  });
});
