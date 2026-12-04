// Emailing client invoices: one invoice at a time from the screen, a whole billing run, or
// automatically after scheduled billing.
import { createError } from "../../../utils/error.js";
import { logAuditEvent } from "../../../utils/auditLogger.js";
import { emitToCompany } from "../../../utils/socketManager.js";
import Company from "../../../models/Company.js";
import Client from "../models/Client.js";
import ClientInteraction from "../models/ClientInteraction.js";
import { getClientBillingSettings } from "./clientContractService.js";
import { sendInvoiceEmail, invoiceEmailBlocker } from "./clientEmailService.js";
import { generateClientInvoicePdf } from "./clientInvoicePdfService.js";
import { postClientInvoice } from "./clientInvoicePostingService.js";

export const auditInvoice = (req, invoice, action, message, metadata = {}) =>
  logAuditEvent({
    req,
    company: invoice.business,
    action: `client_invoice.${action}`,
    category: "finance",
    targetType: "ClientInvoice",
    targetId: invoice._id,
    targetName: invoice.invoiceNumber,
    message,
    metadata,
  });

// Posts (when still a draft) and emails one invoice with its PDF attached and payment details in
// the body. It is marked "sent" only when the email actually went out:
//  - can't be emailed at all (no SMTP account, no client email) → 400 before anything changes,
//    so a draft stays a draft;
//  - the mail server refuses → the invoice stays posted (not sent), the failure is logged on the
//    client, and a 502 says so — send again once fixed.
export const deliverInvoice = async ({ req, business, userId, invoice, company, billing }) => {
  const client = await Client.findOne({ _id: invoice.client, business }).lean();
  if (!client) throw createError(404, "Client not found");
  const blocker = invoiceEmailBlocker(client, company);
  if (blocker) throw createError(400, blocker);

  // GL posting happens on the draft → posted transition; postClientInvoice commits the journal and
  // the status change in one transaction, and an already-posted invoice never posts again.
  const wasDraft = invoice.status === "draft";
  if (wasDraft) await postClientInvoice({ invoice, userId, targetStatus: "posted" });

  // The PDF is attached when it renders; a render failure still sends the summary email.
  let pdf = null;
  try {
    pdf = await generateClientInvoicePdf(invoice._id, business);
  } catch (err) {
    console.error(`[sendInvoice] PDF for ${invoice.invoiceNumber} failed:`, err?.message || err);
  }
  const emailResult = await sendInvoiceEmail(invoice.toObject(), client, company, { pdf, billing });
  const recipients = emailResult.success ? [...emailResult.to, ...emailResult.cc].join(", ") : "";

  if (emailResult.success) {
    invoice.sentAt = new Date();
    if (invoice.status === "posted") invoice.status = "sent";
    await invoice.save();
  }

  await ClientInteraction.create({
    business,
    client: invoice.client,
    type: "email",
    subject: `Invoice ${invoice.invoiceNumber} ${emailResult.success ? "sent" : "email failed"}`,
    body: emailResult.success
      ? `Invoice ${invoice.invoiceNumber} emailed to ${recipients}${pdf ? " with the PDF attached" : " (PDF could not be attached)"}.`
      : `Invoice ${invoice.invoiceNumber} could not be emailed — ${emailResult.reason || "unknown error"}.`,
    relatedInvoice: invoice._id,
    emailStatus: emailResult.success ? "sent" : "failed",
    createdBy: userId,
  });
  await auditInvoice(
    req, invoice,
    emailResult.success ? (wasDraft ? "posted_and_sent" : "sent") : "email_failed",
    emailResult.success
      ? `Invoice ${invoice.invoiceNumber} ${wasDraft ? "posted and " : ""}emailed to ${recipients}`
      : `Invoice ${invoice.invoiceNumber} email failed: ${emailResult.reason}`,
    { emailDelivered: emailResult.success, pdfAttached: Boolean(pdf), recipients: emailResult.success ? emailResult.to.concat(emailResult.cc) : [] }
  );
  emitToCompany(String(business), "clients:invoice:updated", { invoiceId: String(invoice._id), status: invoice.status });

  if (!emailResult.success) {
    throw createError(502, `Invoice ${invoice.invoiceNumber} ${wasDraft ? "was posted but " : ""}could not be emailed: ${emailResult.reason}. It is not marked as sent — fix this and send again.`);
  }
  return { invoice, emailResult, recipients, pdfAttached: Boolean(pdf) };
};

export const loadSendContext = async (business) => {
  const [company, billing] = await Promise.all([Company.findById(business).lean(), getClientBillingSettings(business)]);
  return { company, billing };
};
