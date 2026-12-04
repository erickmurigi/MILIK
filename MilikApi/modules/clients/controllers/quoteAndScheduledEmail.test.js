// Emailing quotes, and invoices from scheduled billing; who ran a billing run; staff access to the module.
import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const sendMail = vi.fn();
vi.mock("../../../utils/smtpMailer.js", async (importOriginal) => ({
  ...(await importOriginal()),
  isEmailEnabled: () => true,
  buildCompanySmtpTransporter: () => ({ sendMail }),
}));
vi.mock("../../../utils/pdfRender.js", () => ({ renderHtmlToPdf: vi.fn(async (html) => Buffer.from(html)) }));

import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import Company from "../../../models/Company.js";
import CompanySettings from "../../../models/CompanySettings.js";
import { hasCompanyActionPermission } from "../../../utils/permissionControl.js";
import Client from "../models/Client.js";
import ClientQuote from "../models/ClientQuote.js";
import ClientInvoice from "../models/ClientInvoice.js";
import ClientBillingRun from "../models/ClientBillingRun.js";
import { createQuote, sendQuote, markQuoteSent } from "./quotesController.js";
import { createContract, submitContract } from "./contractsController.js";
import { executeBillingRun } from "./billingController.js";
import { runAutoBillingForAllCompanies } from "../services/clientBillingService.js";
import { generateClientInvoicePdf } from "../services/clientInvoicePdfService.js";

const setup = async ({ billing = {} } = {}) => {
  const company = await createTestCompany({ modules: { clients: true } });
  await createTestChartOfAccounts(company._id);
  await Company.collection.updateOne({ _id: company._id }, { $set: { "communication.emailProfiles": [{
    _id: new mongoose.Types.ObjectId(), enabled: true, isDefault: true, senderName: "X", senderEmail: "b@x.test",
    smtpHost: "smtp.x.test", smtpPort: 465, encryption: "ssl", username: "b@x.test", password: "p",
  }] } });
  await CompanySettings.create({ company: company._id, clientBilling: billing });
  const user = { _id: (await createTestUser({ company })).id, company: String(company._id), adminAccess: true };
  const client = await Client.create({ business: company._id, name: "Kilimo", clientCode: "CLT-00001", email: "a@kilimo.test" });
  return { company, user, client };
};
const line = { itemName: "Subscription", quantity: 1, unitPrice: 1000, billingFrequency: "monthly", taxCodeKey: "vat_exempt" };
const contractFor = async ({ user, client }) => {
  const month = new Date().toISOString().slice(0, 7);
  const res = await callController(createContract, { user, body: { client: String(client._id), startDate: `${month}-01`, openEnded: true, billingDay: 1, autoBill: true, lines: [line] } });
  await callController(submitContract, { user, params: { id: res.payload.contract._id } });
};

beforeEach(() => { sendMail.mockReset(); sendMail.mockResolvedValue({}); });

describe("Emailing quotes", () => {
  const makeQuote = async ({ user, client }) => (await callController(createQuote, { user, body: { client: String(client._id), title: "CRM", lines: [line] } })).payload.quote;

  it("emails the PDF and only then marks the quote sent", async () => {
    const ctx = await setup();
    const quote = await makeQuote(ctx);
    sendMail.mockRejectedValueOnce(new Error("bad password"));
    await expect(callController(sendQuote, { user: ctx.user, params: { id: quote._id } })).rejects.toThrow(/not marked as sent/);
    expect((await ClientQuote.findById(quote._id)).status).toBe("draft");

    await callController(sendQuote, { user: ctx.user, params: { id: quote._id } });
    const mail = sendMail.mock.calls[1][0];
    expect(mail.to).toEqual(["a@kilimo.test"]);
    expect(mail.subject).toBe(`Quotation ${quote.quoteNumber} from ${ctx.company.companyName}`);
    expect(mail.attachments[0].filename).toBe(`Quote-${quote.quoteNumber}.pdf`);
    const saved = await ClientQuote.findById(quote._id);
    expect(saved.status).toBe("sent");
    expect(saved.emailedAt).toBeTruthy();
  }, 90000);

  it("can be marked sent without emailing", async () => {
    const ctx = await setup();
    const quote = await makeQuote(ctx);
    await callController(markQuoteSent, { user: ctx.user, params: { id: quote._id } });
    const saved = await ClientQuote.findById(quote._id);
    expect([saved.status, saved.emailedAt]).toEqual(["sent", null]);
    expect(sendMail).not.toHaveBeenCalled();
  }, 90000);
});

describe("Scheduled billing emails", () => {
  it("sends nothing unless the company switched it on", async () => {
    const ctx = await setup();
    await contractFor(ctx);
    await runAutoBillingForAllCompanies({});
    expect(await ClientInvoice.countDocuments({ business: ctx.company._id })).toBe(1);
    expect(sendMail).not.toHaveBeenCalled();
  }, 90000);

  it("emails once when on, with the company name and no internal wording in the PDF", async () => {
    const ctx = await setup({ billing: { emailScheduledInvoices: true } });
    await contractFor(ctx);
    await runAutoBillingForAllCompanies({});
    await runAutoBillingForAllCompanies({});
    expect(sendMail).toHaveBeenCalledTimes(1);
    const invoice = await ClientInvoice.findOne({ business: ctx.company._id });
    expect(sendMail.mock.calls[0][0].subject).toBe(`Invoice ${invoice.invoiceNumber} from ${ctx.company.companyName}`);
    expect(invoice.status).toBe("sent");
    const html = String(await generateClientInvoicePdf(invoice._id, ctx.company._id));
    expect(html).toContain("Issued</span>");
    expect(html).not.toMatch(/not submitted|>Posted<|>Sent</);
    const run = await ClientBillingRun.findOne({ business: ctx.company._id, invoiceCount: 1 });
    expect(run.emailNote).toContain("1 of 1");
  }, 90000);

  it("never emails runs that create drafts", async () => {
    const ctx = await setup({ billing: { emailScheduledInvoices: true, billingRunPostsAsDraft: true } });
    await contractFor(ctx);
    await runAutoBillingForAllCompanies({});
    expect(sendMail).not.toHaveBeenCalled();
  }, 90000);
});

describe("Access", () => {
  it("records who ran billing, even the built-in admin with no user record", async () => {
    const ctx = await setup();
    const admin = { id: "milik-admin", email: "admin@milik.test", isSystemAdmin: true, company: String(ctx.company._id) };
    const res = await callController(executeBillingRun, { user: admin, body: {} });
    expect(res.payload.run.runByName).toBe("admin@milik.test");
  }, 90000);

  it("staff with Full access can create; View only can't", async () => {
    const { company } = await setup();
    const can = (level, action) => hasCompanyActionPermission({
      user: { company: String(company._id), companyAssignments: [{ company: String(company._id), moduleAccess: { clients: level } }] },
      company: company.toObject(), moduleKey: "clients", resource: "clientInvoices", action,
    });
    expect([can("Full access", "create"), can("View only", "create"), can("View only", "view"), can("Not allowed", "view")]).toEqual([true, false, true, false]);
  }, 90000);
});
