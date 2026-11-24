// Withholding tax on agent commissions is decided by the agent (company default / exempt / own rate; employees
// 0), can be overridden on a deal or on one open commission, and is never reset by a rate recalculation.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import SaleAgent from "../models/SaleAgent.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleListing from "../models/SaleListing.js";
import SaleCommission from "../models/SaleCommission.js";
import { createDeal } from "./dealsController.js";
import { changeCommissionWht } from "./commissionsController.js";
import { updateAgent } from "./agentsController.js";
import { updateCommissionDefaults } from "./settingsController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true, accounts: true } });
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  const mkAgent = (extra = {}) =>
    SaleAgent.create({ business, agentNumber: `AG-${++seq}`, fullName: `Agent ${seq}`, commissionRate: 2, commissionType: "percentage", ...extra });
  const newDeal = async (agent, extra = {}) => {
    const m = ++seq;
    const listing = await SaleListing.create({ business, listingNumber: `L-${m}`, title: `Plot ${m}`, askingPrice: 1_000_000 });
    const buyer = await SaleBuyer.create({ business, buyerNumber: `B-${m}`, fullName: `Buyer ${m}` });
    const res = await call(createDeal, { body: { listing: String(listing._id), buyer: String(buyer._id), agent: String(agent._id), agreedPrice: 1_000_000, ...extra } });
    return SaleCommission.findOne({ business, deal: res.payload._id }).lean();
  };
  const reload = (c) => SaleCommission.findById(c._id).lean();
  return { business, call, mkAgent, newDeal, reload };
};

describe("commission WHT", () => {
  it("comes from the agent: company default, exempt, own rate, employee", async () => {
    const { mkAgent, newDeal } = await setup();
    expect(await newDeal(await mkAgent())).toMatchObject({ whtRate: 5, whtAmount: 1_000, netAmount: 19_000, whtOverridden: false });
    expect(await newDeal(await mkAgent({ whtMode: "exempt", whtCertificate: "KRA-EX-1" }))).toMatchObject({ whtRate: 0, whtAmount: 0 });
    expect(await newDeal(await mkAgent({ whtMode: "custom", whtRate: 3 }))).toMatchObject({ whtRate: 3, whtAmount: 600 });
    expect(await newDeal(await mkAgent({ agentType: "employee" }))).toMatchObject({ whtRate: 0 });
    // a rate typed on the deal wins and is marked as an override
    expect(await newDeal(await mkAgent(), { whtRate: 10 })).toMatchObject({ whtRate: 10, whtOverridden: true });
  });

  it("an agent's commission-rate change keeps each commission's WHT (the old reset-to-default bug)", async () => {
    const { call, mkAgent, newDeal, reload } = await setup();
    const employee = await mkAgent({ agentType: "employee" });
    const broker = await mkAgent();
    const empC = await newDeal(employee);
    const overC = await newDeal(broker, { whtRate: 0 });
    await call(updateAgent, { params: { id: String(employee._id) }, body: { commissionRate: 4 } });
    await call(updateAgent, { params: { id: String(broker._id) }, body: { commissionRate: 4 } });
    expect(await reload(empC)).toMatchObject({ commissionAmount: 40_000, whtRate: 0, netAmount: 40_000 });
    expect(await reload(overC)).toMatchObject({ commissionAmount: 40_000, whtRate: 0, netAmount: 40_000 });
  });

  it("changing an agent's WHT setting moves their open commissions, not overridden ones", async () => {
    const { call, mkAgent, newDeal, reload } = await setup();
    const agent = await mkAgent();
    const plain = await newDeal(agent);
    const overridden = await newDeal(agent, { whtRate: 7 });
    await expect(call(updateAgent, { params: { id: String(agent._id) }, body: { whtMode: "custom", whtRate: "" } })).rejects.toThrow(/WHT rate/);
    await call(updateAgent, { params: { id: String(agent._id) }, body: { whtMode: "exempt", whtCertificate: "KRA-EX-9" } });
    expect(await reload(plain)).toMatchObject({ whtRate: 0, whtAmount: 0, netAmount: 20_000 });
    expect(await reload(overridden)).toMatchObject({ whtRate: 7 });
  });

  it("a new company default moves open commissions of agents on the default only", async () => {
    const { call, mkAgent, newDeal, reload } = await setup();
    const onDefault = await newDeal(await mkAgent());
    const ownRate = await newDeal(await mkAgent({ whtMode: "custom", whtRate: 3 }));
    await call(updateCommissionDefaults, { body: { whtRate: 10 } });
    expect(await reload(onDefault)).toMatchObject({ whtRate: 10, whtAmount: 2_000, netAmount: 18_000 });
    expect(await reload(ownRate)).toMatchObject({ whtRate: 3 });
  });

  it("changing WHT on one commission needs a reason, sticks, and is refused once anything is paid out", async () => {
    const { business, call, mkAgent, newDeal, reload } = await setup();
    const agent = await mkAgent();
    const c = await newDeal(agent);
    const change = (body) => call(changeCommissionWht, { params: { id: String(c._id) }, body });
    await expect(change({ whtRate: 0 })).rejects.toThrow(/reason/);
    await expect(change({ whtRate: 50, reason: "x" })).rejects.toThrow(/between 0 and/);
    const { payload } = await change({ whtRate: 0, reason: "Exemption certificate for this sale" });
    expect(payload).toMatchObject({ whtRate: 0, whtAmount: 0, netAmount: 20_000, whtOverridden: true });

    // a later company default change leaves it alone
    await call(updateCommissionDefaults, { body: { whtRate: 10 } });
    expect((await reload(c)).whtRate).toBe(0);

    await SaleCommission.updateOne({ _id: c._id, business }, { paidOutAmount: 5_000 });
    await expect(change({ whtRate: 5, reason: "undo" })).rejects.toThrow(/already paid out/);
  });
});
