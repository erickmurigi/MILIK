// Emailing client invoices: the PDF goes attached, the client's invoice contacts are copied, the
// payment instructions are in the body, and an invoice is marked "sent" only when the email
// actually went out. Also covers "email every invoice of a billing run".
import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const sendMail = vi.fn();
vi.mock("../../../utils/smtpMailer.js", async (importOriginal) => ({
  ...(await importOriginal()),
  isEmailEnabled: () => true,
  buildCompanySmtpTransporter: () => ({ sendMail }),
}));
vi.mock("../services/clientInvoicePdfService.js", async (importOriginal) => ({
  ...(await importOriginal()),
  generateClientInvoicePdf: vi.fn(async () => Buffer.from("%PDF-1.4 test")),
}));

import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser } from "../../../test/factories.js";
import Company from "../../../models/Company.js";
import CompanySettings from "../../../models/CompanySettings.js";
import FinancialLedgerEntry from "../../../models/FinancialLedgerEntry.js";
import Client from "../models/Client.js";
import ClientInvoice from "../models/ClientInvoice.js";
import ClientInteraction from "../models/ClientInteraction.js";
import ClientBillingRun from "../models/ClientBillingRun.js";
import { createInvoice, sendInvoice, sendBillingRunInvoices } from "./invoicesController.js";

const emailProfile = {
  _id: new mongoose.Types.ObjectId(),
  enabled: true,
  isDefault: true,
  senderName: "Milik Software",
  senderEmail: "billing@milik.test",
  smtpHost: "smtp.gmail.com",
  smtpPort: 465,
  encryption: "ssl",
  username: "billing@milik.test",
  password: "app-password",
};

const setup = async ({ smtp = true } = {}) => {
  const company = await createTestCompany({ modules: { clients: true } });
  await createTestChartOfAccounts(company._id);
  if (smtp) {
    await Company.collection.updateOne({ _id: company._id }, { $set: { "communication.emailProfiles": [emailProfile] } });
  }
  await CompanySettings.create({
    company: company._id,
    clientBilling: { mpesaPaybill: "522522", bankDetails: { bankName: "KCB", accountName: "Milik Software Ltd", accountNumber: "1234567890" } },
  });
  const user = { _id: (await createTestUser({ company })).id, company: String(company._id), adminAccess: true };
  const client = await Client.create({
    business: company._id, name: "Kilimo Traders", clientCode: "CLT-00001", email: "accounts@kilimo.test",
    contactPersons: [
      { name: "Jane", email: "jane@kilimo.test", receivesInvoices: "to" },
      { name: "Finance", email: "finance@kilimo.test", receivesInvoices: "cc" },
      { name: "Sales", email: "sales@kilimo.test", receivesInvoices: "none" },
    ],
  });
  const draft = async (forClient = client) => (await callController(createInvoice, {
    user,
    body: { client: String(forClient._id), dueDate: "2026-12-31", vatRate: 16, lineItems: [{ description: "Licence", quantity: 1, unitPrice: 10000, taxable: true }] },
  })).payload.invoice;
  return { company, user, client, draft };
};

beforeEach(() => {
  sendMail.mockReset();
  sendMail.mockResolvedValue({ messageId: "ok" });
});

describe("Sending client invoices by email", () => {
  it("posts a draft, emails it with the PDF, contacts and payment details, then marks it sent", async () => {
    const { company, user, draft } = await setup();
    const inv = await draft();

    const res = await callController(sendInvoice, { user, params: { id: inv._id } });
    expect(res.statusCode).toBe(200);
    expect(res.payload.invoice.status).toBe("sent");
    expect(res.payload.invoice.sentAt).toBeTruthy();
    expect(res.payload.message).toContain("accounts@kilimo.test");

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toEqual(["accounts@kilimo.test", "jane@kilimo.test"]);
    expect(mail.cc).toEqual(["finance@kilimo.test"]);
    expect(JSON.stringify(mail)).not.toContain("sales@kilimo.test");
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments[0]).toMatchObject({ filename: `Invoice-${inv.invoiceNumber}.pdf`, contentType: "application/pdf" });
    expect(mail.html).toContain("How to pay");
    expect(mail.html).toContain("Paybill 522522, Account CLT-00001");
    expect(mail.html).toContain("Account no: 1234567890");
    expect(mail.text).toContain("Paybill 522522");

    const ledger = await FinancialLedgerEntry.countDocuments({ business: company._id, sourceTransactionId: String(inv._id) });
    expect(ledger).toBeGreaterThan(0);
  }, 60000);

  it("refuses before changing anything when the client has no email or SMTP isn't set up", async () => {
    const { company, user, draft } = await setup();
    const noEmail = await Client.create({ business: company._id, name: "No Mail Ltd", clientCode: "CLT-00002" });
    const inv = await draft(noEmail);
    await expect(callController(sendInvoice, { user, params: { id: inv._id } })).rejects.toMatchObject({ status: 400 });
    const after = await ClientInvoice.findById(inv._id).lean();
    expect(after.status).toBe("draft");
    expect(await FinancialLedgerEntry.countDocuments({ business: company._id, sourceTransactionId: String(inv._id) })).toBe(0);

    const other = await setup({ smtp: false });
    const inv2 = await other.draft();
    await expect(callController(sendInvoice, { user: other.user, params: { id: inv2._id } })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("SMTP") });
    expect((await ClientInvoice.findById(inv2._id).lean()).status).toBe("draft");
    expect(sendMail).not.toHaveBeenCalled();
  }, 60000);

  it("leaves the invoice posted but not sent when the mail server refuses, and logs why", async () => {
    const { user, client, draft } = await setup();
    const inv = await draft();
    sendMail.mockRejectedValueOnce(new Error("Invalid login: 535 Username and Password not accepted"));

    await expect(callController(sendInvoice, { user, params: { id: inv._id } })).rejects.toMatchObject({ status: 502, message: expect.stringContaining("not marked as sent") });
    const after = await ClientInvoice.findById(inv._id).lean();
    expect(after.status).toBe("posted");
    expect(after.sentAt).toBeNull();
    const log = await ClientInteraction.findOne({ client: client._id, relatedInvoice: inv._id }).lean();
    expect(log.emailStatus).toBe("failed");
    expect(log.body).toContain("535");

    // Fixed → send again: now sent, and never posted twice.
    const retry = await callController(sendInvoice, { user, params: { id: inv._id } });
    expect(retry.payload.invoice.status).toBe("sent");
  }, 60000);

  it("emails every unsent invoice of a billing run and reports the ones that failed", async () => {
    const { company, user, draft } = await setup();
    const ok1 = await draft();
    const ok2 = await draft();
    const noEmail = await Client.create({ business: company._id, name: "No Mail Ltd", clientCode: "CLT-00009" });
    const bad = await draft(noEmail);
    const run = await ClientBillingRun.create({ business: company._id, triggeredBy: "manual", period: "2026-12", asOfDate: new Date(), issueDate: new Date(), invoices: [ok1._id, ok2._id, bad._id] });

    // Batches: one at a time reports what is left.
    const first = await callController(sendBillingRunInvoices, { user, params: { id: String(run._id) }, body: { limit: 1 } });
    expect(first.payload.sent).toHaveLength(1);
    expect(first.payload.remaining).toBe(2);

    const res = await callController(sendBillingRunInvoices, { user, params: { id: String(run._id) }, body: { limit: 5 } });
    expect(res.statusCode).toBe(200);
    expect([...first.payload.sent, ...res.payload.sent].map((s) => s.invoiceNumber).sort()).toEqual([ok1.invoiceNumber, ok2.invoiceNumber].sort());
    expect(res.payload.failed).toEqual([expect.objectContaining({ invoiceNumber: bad.invoiceNumber, reason: expect.stringContaining("no email address") })]);
    expect(res.payload.remaining).toBe(0); // the failed one is not counted as still to do
    expect(sendMail).toHaveBeenCalledTimes(2);

    // Excluding the failed one (what the page does mid-loop) leaves nothing to send.
    const excluded = await callController(sendBillingRunInvoices, { user, params: { id: String(run._id) }, body: { exclude: [String(bad._id)] } });
    expect(excluded.payload.sent).toHaveLength(0);
    expect(excluded.payload.remaining).toBe(0);

    // Running it again only retries what is still unsent.
    sendMail.mockClear();
    const again = await callController(sendBillingRunInvoices, { user, params: { id: String(run._id) } });
    expect(again.payload.sent).toHaveLength(0);
    expect(again.payload.failed).toHaveLength(1);
    expect(sendMail).not.toHaveBeenCalled();
  }, 90000);
});
