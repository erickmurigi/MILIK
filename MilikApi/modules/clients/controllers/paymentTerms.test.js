// Invoice due dates: contract terms (if set) -> client terms (if set) -> company default.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import Client from "../models/Client.js";
import ClientContract from "../models/ClientContract.js";
import ClientInvoice from "../models/ClientInvoice.js";
import { createContract, submitContract, updateContract } from "./contractsController.js";
import { executeBillingRun, updateBillingSettings } from "./billingController.js";
import { computeDueDate, normalizePaymentTerms } from "../services/clientPaymentTerms.js";

const iso = (d) => new Date(d).toISOString().slice(0, 10);

describe("computeDueDate", () => {
  const issue = new Date("2026-12-10");
  it.each([
    [{ type: "net", days: 30 }, "2027-01-09"],
    [{ type: "net", days: 0 }, "2026-12-10"],
    [{ type: "eom", days: 0 }, "2026-12-31"],
    [{ type: "eom", days: 5 }, "2027-01-05"],
    [{ type: "day_next_month", days: 5 }, "2027-01-05"],
    [{ type: "day_this_month", days: 20 }, "2026-12-20"],
    [{ type: "day_this_month", days: 5 }, "2027-01-05"], // day already passed -> next month
  ])("%o", (terms, due) => expect(iso(computeDueDate(issue, terms))).toBe(due));

  it("clamps day 31 to the month's last day", () => {
    expect(iso(computeDueDate(new Date("2027-01-15"), { type: "day_next_month", days: 31 }))).toBe("2027-02-28");
  });

  it("validates", () => {
    expect(normalizePaymentTerms("", "net")).toBeNull();
    expect(() => normalizePaymentTerms(32, "day_next_month")).toThrow();
    expect(() => normalizePaymentTerms(-1, "net")).toThrow();
  });
});

describe("billing run due dates", () => {
  it("uses contract, then client, then company terms", async () => {
    const company = await createTestCompany({ modules: { clients: true } });
    await createTestChartOfAccounts(company._id);
    const user = { _id: (await createTestUser({ company })).id, company: String(company._id), adminAccess: true };
    await callController(updateBillingSettings, { user, body: { defaultPaymentTermsDays: 5, defaultPaymentTermsType: "day_next_month" } });

    const plain = await Client.create({ business: company._id, name: "Uses company default", clientCode: "CLT-00001" });
    const net14 = await Client.create({ business: company._id, name: "Client net 14", clientCode: "CLT-00002", terms: { paymentTermsDays: 14, paymentTermsType: "net" } });
    const own = await Client.create({ business: company._id, name: "Contract override", clientCode: "CLT-00003", terms: { paymentTermsDays: 14 } });

    const make = async (client, extra = {}) => {
      const res = await callController(createContract, {
        user,
        body: {
          client: String(client._id), startDate: "2026-12-01", endDate: "2027-11-30", billingDay: 1, escalationPercent: 0, ...extra,
          lines: [{ itemName: "Subscription", quantity: 1, unitPrice: 1000, billingFrequency: "monthly", taxCodeKey: "vat_exempt" }],
        },
      });
      await callController(submitContract, { user, params: { id: res.payload.contract._id } });
      return res.payload.contract._id;
    };
    await make(plain);
    await make(net14);
    const ownId = await make(own, { paymentTermsDays: 7, paymentTermsType: "net" });
    expect((await ClientContract.findById(ownId).lean()).paymentTermsDays).toBe(7);

    const run = await callController(executeBillingRun, { user, body: { period: "2026-12", issueDate: "2026-12-01" } });
    expect(run.payload.run.invoiceCount).toBe(3);
    const invs = await ClientInvoice.find({ business: company._id, billingRun: run.payload.run._id }).lean();
    const dueFor = (c) => iso(invs.find((i) => String(i.client) === String(c._id)).dueDate);
    expect(dueFor(plain)).toBe("2027-01-05"); // company: 5th of the following month
    expect(dueFor(net14)).toBe("2026-12-15"); // client: 14 days
    expect(dueFor(own)).toBe("2026-12-08"); // contract: 7 days
  }, 90000);

  it("a live contract's payment terms change without an amendment", async () => {
    const company = await createTestCompany({ modules: { clients: true } });
    await createTestChartOfAccounts(company._id);
    const user = { _id: (await createTestUser({ company })).id, company: String(company._id), adminAccess: true };
    const client = await Client.create({ business: company._id, name: "Lex", clientCode: "CLT-00001" });
    const res = await callController(createContract, {
      user,
      body: { client: String(client._id), startDate: "2026-12-01", endDate: "2027-11-30", lines: [{ itemName: "S", quantity: 1, unitPrice: 1000, billingFrequency: "monthly", taxCodeKey: "vat_exempt" }] },
    });
    const id = res.payload.contract._id;
    expect(res.payload.contract.paymentTermsDays).toBeNull(); // blank = inherit
    await callController(submitContract, { user, params: { id } });
    await callController(updateContract, { user, params: { id }, body: { paymentTermsDays: 10, paymentTermsType: "net" } });
    expect((await ClientContract.findById(id).lean()).paymentTermsDays).toBe(10);
  }, 60000);
});
