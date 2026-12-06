import {
  buildCompanySmtpTransporter,
  resolveCompanyMailSender,
  buildCompanyInternalCopyRecipients,
  isEmailEnabled,
} from "../../../utils/smtpMailer.js";
import { getPrimaryEmailProfile, getRawEmailProfiles } from "../../../utils/companyModules.js";
import { buildPaymentInstructions } from "./clientInvoicePdfService.js";
import { getCompanyDetails } from "../../../utils/printKitCore.js";

// ─── Helpers ────────────────────────────────────────────────────────────────

// Company records keep their name in companyName
const companyNameOf = (company) => company?.companyName || company?.name || "";

const escapeHtml = (value = "") =>
  String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Exported so renewalReminderService.js's SMS fallback formats amounts/dates
// identically to this file's own emails, instead of re-implementing them.
export const formatCurrency = (value, currency = "KES") => {
  const amount = Number(value || 0);
  return `${currency} ${amount.toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

export const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-KE", { year: "numeric", month: "short", day: "numeric" });
};

/**
 * Resolve the primary SMTP profile from a Company document.
 * Returns null when no usable profile is found.
 */
const resolveEmailProfile = (company) => {
  const profiles = getRawEmailProfiles(company?.communication || {});
  const profile = getPrimaryEmailProfile(
    profiles,
    company?.communication?.defaultEmailProfileId || null
  );
  return profile?.enabled ? profile : null;
};

// ─── Invoice email ───────────────────────────────────────────────────────────

// Who gets a client's invoices: the client's own email plus contact persons marked "to" go in To,
// contacts marked "cc" in Cc (the same people payment reminders go to).
export const invoiceEmailRecipients = (client) => {
  const norm = (e) => String(e || "").trim().toLowerCase();
  const to = [];
  const cc = [];
  if (client?.email) to.push(norm(client.email));
  for (const contact of client?.contactPersons || []) {
    if (!contact?.email) continue;
    if (contact.receivesInvoices === "to") to.push(norm(contact.email));
    else if (contact.receivesInvoices === "cc") cc.push(norm(contact.email));
  }
  const toList = [...new Set(to.filter(Boolean))];
  return { to: toList, cc: [...new Set(cc.filter(Boolean))].filter((e) => !toList.includes(e)) };
};

// nodemailer To/Cc/Bcc for a client email: invoice recipients plus the company's internal copy.
const clientMailRecipients = (client, profile) => {
  const { to, cc } = invoiceEmailRecipients(client);
  const internal = buildCompanyInternalCopyRecipients(profile);
  const ccAll = [...new Set([...cc, internal.cc].filter(Boolean))];
  return { to, ...(ccAll.length ? { cc: ccAll } : {}), ...(internal.bcc ? { bcc: internal.bcc } : {}) };
};

// Why this company can't email at all right now, or null.
export const companyEmailBlocker = (company) => {
  if (!isEmailEnabled()) return "Email sending is switched off on this server";
  if (!resolveEmailProfile(company)) return "No email account is set up for this company yet — set up the company's SMTP email first";
  return null;
};

// Why this invoice can't be emailed to this client right now, or null when it can.
export const invoiceEmailBlocker = (client, company) =>
  companyEmailBlocker(company) ||
  (invoiceEmailRecipients(client).to.length ? null : `${client?.name || "This client"} has no email address — add one on the client, or mark a contact person to receive invoices`);

/**
 * Emails an invoice to the client's invoice recipients, with the PDF attached when given and the
 * payment instructions (bank, M-Pesa paybill + account) in the body.
 * Returns { success: true, to, cc } or { success: false, reason }. Never throws.
 */
export const sendInvoiceEmail = async (invoice, client, company, { pdf = null, billing = {} } = {}) => {
  const blocker = invoiceEmailBlocker(client, company);
  if (blocker) return { success: false, reason: blocker };
  const profile = resolveEmailProfile(company);
  const { to: toList, cc: ccList } = invoiceEmailRecipients(client);
  const internalCopy = buildCompanyInternalCopyRecipients(profile);
  const cc = [...new Set([...ccList, internalCopy.cc].filter(Boolean))];
  const paymentLines = buildPaymentInstructions({ company, billing, client });

  const currency = invoice.currency || "KES";
  const vatRate = Number(invoice.vatRate || 0);
  const subtotal = Number(invoice.subtotal || 0);
  const vatAmount = Number(invoice.vatAmount || 0);
  const total = Number(invoice.total || 0);
  const paidAmount = Number(invoice.paidAmount || 0);
  const balanceDue = Math.max(0, total - paidAmount);

  const companyName = escapeHtml(companyNameOf(company));
  const companyAddress = escapeHtml(
    getCompanyDetails(company).address
  );

  // Line items table rows
  const lineItemRows = (Array.isArray(invoice.lineItems) ? invoice.lineItems : [])
    .map(
      (item) => `
      <tr>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;">${escapeHtml(item.description)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;text-align:center;">${Number(item.quantity || 0)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;text-align:right;">${formatCurrency(item.unitPrice, currency)}</td>
        <td style="padding:6px 10px;border-bottom:1px solid #e5e7eb;text-align:right;">${formatCurrency(item.amount, currency)}</td>
      </tr>`
    )
    .join("");

  const periodLine =
    invoice.periodStart && invoice.periodEnd
      ? `<tr><td style="padding:4px 10px;color:#6b7280;">Period</td><td style="padding:4px 10px;">${formatDate(invoice.periodStart)} – ${formatDate(invoice.periodEnd)}</td></tr>`
      : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Invoice ${escapeHtml(invoice.invoiceNumber)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;font-size:14px;color:#111827;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;">
    <tr>
      <td align="center">
        <table width="620" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">

          <!-- Header -->
          <tr>
            <td style="background:#0B3B2E;padding:24px 32px;">
              ${/^https?:/i.test(company?.logo || "") ? `<img src="${escapeHtml(company.logo)}" alt="${companyName}" style="max-height:48px;margin-bottom:8px;display:block;" />` : ""}
              <div style="color:#ffffff;font-size:20px;font-weight:bold;">${companyName}</div>
              ${companyAddress ? `<div style="color:#d1fae5;font-size:12px;margin-top:4px;">${companyAddress}</div>` : ""}
            </td>
          </tr>

          <!-- Invoice title -->
          <tr>
            <td style="padding:24px 32px 8px;">
              <div style="font-size:22px;font-weight:bold;color:#0B3B2E;">TAX INVOICE</div>
            </td>
          </tr>

          <!-- Invoice meta -->
          <tr>
            <td style="padding:0 32px 20px;">
              <table cellpadding="0" cellspacing="0">
                <tr><td style="padding:4px 10px;color:#6b7280;min-width:120px;">Invoice No.</td><td style="padding:4px 10px;font-weight:bold;">${escapeHtml(invoice.invoiceNumber)}</td></tr>
                <tr><td style="padding:4px 10px;color:#6b7280;">Issue Date</td><td style="padding:4px 10px;">${formatDate(invoice.issueDate)}</td></tr>
                <tr><td style="padding:4px 10px;color:#6b7280;">Due Date</td><td style="padding:4px 10px;color:#dc2626;font-weight:bold;">${formatDate(invoice.dueDate)}</td></tr>
                ${periodLine}
              </table>
            </td>
          </tr>

          <!-- Bill to -->
          <tr>
            <td style="padding:0 32px 20px;">
              <div style="font-size:12px;color:#6b7280;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:6px;">Bill To</div>
              <div style="font-weight:bold;">${escapeHtml(client?.name || "")}</div>
              ${client?.email ? `<div style="color:#4b5563;">${escapeHtml(client.email)}</div>` : ""}
              ${client?.phone ? `<div style="color:#4b5563;">${escapeHtml(client.phone)}</div>` : ""}
            </td>
          </tr>

          <!-- Greeting -->
          <tr>
            <td style="padding:0 32px 16px;">
              <p style="margin:0;color:#374151;">Dear ${escapeHtml(client?.name || "Client")},</p>
              <p style="margin:8px 0 0;color:#374151;">${pdf ? `Please find attached invoice <strong>${escapeHtml(invoice.invoiceNumber)}</strong>; a summary is below.` : "Please find your invoice details below."} Kindly settle the balance due by the due date above.</p>
            </td>
          </tr>

          <!-- Line items -->
          <tr>
            <td style="padding:0 32px 0;">
              <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:4px;overflow:hidden;">
                <thead>
                  <tr style="background:#f9fafb;">
                    <th style="padding:8px 10px;text-align:left;font-size:12px;color:#6b7280;text-transform:uppercase;border-bottom:1px solid #e5e7eb;">Description</th>
                    <th style="padding:8px 10px;text-align:center;font-size:12px;color:#6b7280;text-transform:uppercase;border-bottom:1px solid #e5e7eb;">Qty</th>
                    <th style="padding:8px 10px;text-align:right;font-size:12px;color:#6b7280;text-transform:uppercase;border-bottom:1px solid #e5e7eb;">Unit Price</th>
                    <th style="padding:8px 10px;text-align:right;font-size:12px;color:#6b7280;text-transform:uppercase;border-bottom:1px solid #e5e7eb;">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  ${lineItemRows}
                </tbody>
              </table>
            </td>
          </tr>

          <!-- Totals -->
          <tr>
            <td style="padding:16px 32px 24px;">
              <table align="right" cellpadding="0" cellspacing="0" style="min-width:280px;">
                <tr>
                  <td style="padding:4px 10px;color:#6b7280;">Subtotal</td>
                  <td style="padding:4px 10px;text-align:right;">${formatCurrency(subtotal, currency)}</td>
                </tr>
                ${vatRate > 0 ? `
                <tr>
                  <td style="padding:4px 10px;color:#6b7280;">VAT (${vatRate}%)</td>
                  <td style="padding:4px 10px;text-align:right;">${formatCurrency(vatAmount, currency)}</td>
                </tr>` : ""}
                <tr style="border-top:2px solid #0B3B2E;">
                  <td style="padding:8px 10px;font-weight:bold;">Total</td>
                  <td style="padding:8px 10px;text-align:right;font-weight:bold;font-size:16px;">${formatCurrency(total, currency)}</td>
                </tr>
                ${paidAmount > 0 ? `
                <tr>
                  <td style="padding:4px 10px;color:#16a34a;">Amount Paid</td>
                  <td style="padding:4px 10px;text-align:right;color:#16a34a;">${formatCurrency(paidAmount, currency)}</td>
                </tr>
                <tr>
                  <td style="padding:4px 10px;font-weight:bold;color:#dc2626;">Balance Due</td>
                  <td style="padding:4px 10px;text-align:right;font-weight:bold;color:#dc2626;">${formatCurrency(balanceDue, currency)}</td>
                </tr>` : ""}
              </table>
            </td>
          </tr>

          <!-- Notes -->
          ${invoice.notes ? `
          <tr>
            <td style="padding:0 32px 24px;">
              <div style="background:#f9fafb;border-left:3px solid #0B3B2E;padding:10px 14px;color:#374151;font-size:13px;">
                <strong>Notes:</strong> ${escapeHtml(invoice.notes)}
              </div>
            </td>
          </tr>` : ""}

          ${paymentLines.length ? `
          <!-- How to pay -->
          <tr>
            <td style="padding:0 32px 24px;">
              <div style="border:1px solid #e5e7eb;border-left:3px solid #F85A00;padding:10px 14px;font-size:13px;color:#374151;">
                <div style="font-weight:bold;color:#0B3B2E;margin-bottom:4px;">How to pay</div>
                ${paymentLines.map((line) => `<div>${escapeHtml(line)}</div>`).join("")}
                <div style="color:#6b7280;margin-top:4px;">Please quote invoice ${escapeHtml(invoice.invoiceNumber)} with your payment.</div>
              </div>
            </td>
          </tr>` : ""}

          <!-- Footer -->
          <tr>
            <td style="background:#f9fafb;padding:16px 32px;text-align:center;color:#6b7280;font-size:12px;border-top:1px solid #e5e7eb;">
              Thank you for your business.<br />
              ${companyName}
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `Invoice ${invoice.invoiceNumber}`,
    ``,
    `Dear ${client?.name || "Client"},`,
    `Please find your invoice details below.`,
    ``,
    `Invoice No.: ${invoice.invoiceNumber}`,
    `Issue Date:  ${formatDate(invoice.issueDate)}`,
    `Due Date:    ${formatDate(invoice.dueDate)}`,
    ``,
    `Subtotal:    ${formatCurrency(subtotal, currency)}`,
    vatRate > 0 ? `VAT (${vatRate}%): ${formatCurrency(vatAmount, currency)}` : "",
    `Total:       ${formatCurrency(total, currency)}`,
    paidAmount > 0 ? `Amount Paid: ${formatCurrency(paidAmount, currency)}` : "",
    paidAmount > 0 ? `Balance Due: ${formatCurrency(balanceDue, currency)}` : "",
    ...(paymentLines.length ? [``, `How to pay:`, ...paymentLines, `Please quote invoice ${invoice.invoiceNumber} with your payment.`] : []),
    pdf ? `The invoice is attached as a PDF.` : "",
    ``,
    `Thank you for your business.`,
    companyNameOf(company),
  ]
    .filter((line) => line !== undefined)
    .join("\n");

  try {
    const transporter = buildCompanySmtpTransporter(profile);
    await transporter.sendMail({
      from: resolveCompanyMailSender(profile),
      to: toList,
      ...(cc.length ? { cc } : {}),
      ...(internalCopy.bcc ? { bcc: internalCopy.bcc } : {}),
      subject: `Invoice ${invoice.invoiceNumber} from ${companyNameOf(company)}`,
      text,
      html,
      replyTo: profile?.replyTo || undefined,
      attachments: pdf ? [{ filename: `Invoice-${invoice.invoiceNumber}.pdf`, content: pdf, contentType: "application/pdf" }] : [],
    });
    return { success: true, to: toList, cc };
  } catch (err) {
    console.error("[clientEmailService] Failed to send invoice email:", err.message);
    return { success: false, reason: err.message };
  }
};

// ─── Quote / proforma email ──────────────────────────────────────────────────

/** Emails a quote or proforma with its PDF to the client's invoice contacts. Never throws. */
export const sendQuoteEmail = async (quote, client, company, { pdf, billing = {} } = {}) => {
  const blocker = invoiceEmailBlocker(client, company);
  if (blocker) return { success: false, reason: blocker };
  const profile = resolveEmailProfile(company);
  const recipients = clientMailRecipients(client, profile);
  const isProforma = quote.kind === "proforma";
  const label = isProforma ? "Proforma invoice" : "Quotation";
  const companyName = companyNameOf(company);
  const total = formatCurrency(quote.total, quote.currency || "KES");
  const payment = isProforma ? buildPaymentInstructions({ company, billing, client }) : [];
  const lines = [
    `Dear ${client?.name || "Client"},`,
    `Please find attached our ${label.toLowerCase()} ${quote.quoteNumber}${quote.title ? ` for ${quote.title}` : ""}.`,
    `Total: ${total}. ${isProforma ? "Payable by" : "Valid until"} ${formatDate(quote.validUntil)}.`,
    ...(payment.length ? ["How to pay:", ...payment] : []),
    isProforma ? "This is not a tax invoice." : "Reply to this email to accept it or to ask any question.",
  ];
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111827;max-width:620px;border:1px solid #e5e7eb;">
  <div style="background:#0B3B2E;color:#ffffff;padding:18px 24px;font-size:18px;font-weight:bold;">${escapeHtml(companyName)}</div>
  <div style="padding:20px 24px;">${lines.map((line) => `<p style="margin:0 0 10px;">${escapeHtml(line)}</p>`).join("")}</div>
</div>`;

  try {
    await buildCompanySmtpTransporter(profile).sendMail({
      from: resolveCompanyMailSender(profile),
      ...recipients,
      subject: `${label} ${quote.quoteNumber} from ${companyName}`,
      text: [...lines, "", companyName].join("\n"),
      html,
      replyTo: profile?.replyTo || undefined,
      attachments: [{ filename: `${isProforma ? "Proforma" : "Quote"}-${quote.quoteNumber}.pdf`, content: pdf, contentType: "application/pdf" }],
    });
    return { success: true, to: [].concat(recipients.to), cc: [].concat(recipients.cc || []) };
  } catch (err) {
    console.error("[clientEmailService] Failed to send quote email:", err.message);
    return { success: false, reason: err.message };
  }
};

// ─── Renewal notice email ────────────────────────────────────────────────────

/**
 * Send a contract renewal notice to the client.
 * Returns { success: true } or { success: false, reason }.
 */
export const sendRenewalNoticeEmail = async (contract, client, company, daysLeft) => {
  if (!isEmailEnabled()) {
    return { success: false, reason: "email_globally_disabled" };
  }

  const profile = resolveEmailProfile(company);
  if (!profile) {
    console.warn("[clientEmailService] No active email profile for renewal notice, business", company?._id);
    return { success: false, reason: "smtp_not_configured" };
  }

  if (!invoiceEmailRecipients(client).to.length) {
    return { success: false, reason: "client_email_missing" };
  }

  const companyName = companyNameOf(company);
  const currency = contract.currency || "KES";
  const proposedValue = Math.round(
    Number(contract.currentValue || 0) * (1 + Number(contract.escalationPercent || 0) / 100) * 100
  ) / 100;

  const subject = `Contract Renewal Notice – ${contract.contractNumber} (${daysLeft} days remaining)`;

  const text = [
    `Dear ${client?.name || "Client"},`,
    ``,
    `This is a reminder that your contract with ${companyName} is due for renewal.`,
    ``,
    `Contract Number: ${contract.contractNumber}`,
    `Contract End Date: ${formatDate(contract.endDate)}`,
    `Days Remaining: ${daysLeft}`,
    `Current Value: ${formatCurrency(contract.currentValue, currency)}`,
    `Proposed Renewed Value: ${formatCurrency(proposedValue, currency)} (${contract.escalationPercent}% escalation)`,
    ``,
    `Please get in touch with us to discuss the renewal terms.`,
    ``,
    `Regards,`,
    companyName,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Contract Renewal Notice</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;font-size:14px;color:#111827;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;">
    <tr>
      <td align="center">
        <table width="580" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
          <tr>
            <td style="background:#1e3a5f;padding:20px 28px;">
              <div style="color:#ffffff;font-size:18px;font-weight:bold;">${escapeHtml(companyName)}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <div style="font-size:18px;font-weight:bold;color:#1e3a5f;margin-bottom:16px;">Contract Renewal Notice</div>
              <p style="margin:0 0 16px;">Dear ${escapeHtml(client?.name || "Client")},</p>
              <p style="margin:0 0 20px;color:#374151;">
                This is a reminder that your contract with <strong>${escapeHtml(companyName)}</strong> is due for renewal in <strong>${daysLeft} day${daysLeft !== 1 ? "s" : ""}</strong>.
              </p>
              <table cellpadding="0" cellspacing="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:4px;width:100%;margin-bottom:20px;">
                <tr>
                  <td style="padding:8px 14px;color:#6b7280;min-width:160px;">Contract Number</td>
                  <td style="padding:8px 14px;font-weight:bold;">${escapeHtml(contract.contractNumber)}</td>
                </tr>
                <tr style="background:#ffffff;">
                  <td style="padding:8px 14px;color:#6b7280;">End Date</td>
                  <td style="padding:8px 14px;color:#dc2626;font-weight:bold;">${formatDate(contract.endDate)}</td>
                </tr>
                <tr>
                  <td style="padding:8px 14px;color:#6b7280;">Current Value</td>
                  <td style="padding:8px 14px;">${formatCurrency(contract.currentValue, currency)}</td>
                </tr>
                <tr style="background:#ffffff;">
                  <td style="padding:8px 14px;color:#6b7280;">Proposed Renewed Value</td>
                  <td style="padding:8px 14px;font-weight:bold;">${formatCurrency(proposedValue, currency)} <span style="color:#6b7280;font-size:12px;">(${contract.escalationPercent}% escalation)</span></td>
                </tr>
              </table>
              <p style="margin:0 0 8px;color:#374151;">Please get in touch with us to discuss the renewal terms at your earliest convenience.</p>
              <p style="margin:0;color:#374151;">Regards,<br /><strong>${escapeHtml(companyName)}</strong></p>
            </td>
          </tr>
          <tr>
            <td style="background:#f9fafb;padding:12px 28px;text-align:center;color:#9ca3af;font-size:12px;border-top:1px solid #e5e7eb;">
              ${escapeHtml(companyName)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  try {
    const transporter = buildCompanySmtpTransporter(profile);
    await transporter.sendMail({
      from: resolveCompanyMailSender(profile),
      ...clientMailRecipients(client, profile),
      subject,
      text,
      html,
      replyTo: profile?.replyTo || undefined,
    });
    return { success: true };
  } catch (err) {
    console.error("[clientEmailService] Failed to send renewal notice:", err.message);
    return { success: false, reason: err.message };
  }
};

// ─── Payment receipt email ────────────────────────────────────────────────────

export const sendReceiptEmail = async (invoice, client, company) => {
  if (!isEmailEnabled()) return { success: false, reason: "email_globally_disabled" };

  const profile = resolveEmailProfile(company);
  if (!profile) return { success: false, reason: "smtp_not_configured" };

  if (!invoiceEmailRecipients(client).to.length) return { success: false, reason: "client_email_missing" };

  const currency   = invoice.currency || "KES";
  const total      = Number(invoice.total || 0);
  const paidAmount = Number(invoice.paidAmount || 0);
  const balance    = Math.max(0, total - paidAmount);
  const companyName = escapeHtml(companyNameOf(company));

  const subject = `Payment Receipt – ${invoice.invoiceNumber}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Payment Receipt</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;font-size:14px;color:#111827;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;">
    <tr>
      <td align="center">
        <table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
          <tr>
            <td style="background:#0B3B2E;padding:20px 28px;">
              <div style="color:#ffffff;font-size:18px;font-weight:bold;">${companyName}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <div style="font-size:18px;font-weight:bold;color:#0B3B2E;margin-bottom:4px;">Payment Receipt</div>
              <div style="color:#16a34a;font-size:13px;margin-bottom:20px;">Payment confirmed — thank you!</div>
              <p style="margin:0 0 20px;">Dear ${escapeHtml(client?.name || "Client")},<br />
              We acknowledge receipt of your payment for invoice <strong>${escapeHtml(invoice.invoiceNumber)}</strong>.</p>
              <table cellpadding="0" cellspacing="0" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:4px;width:100%;margin-bottom:20px;">
                <tr><td style="padding:8px 14px;color:#6b7280;min-width:150px;">Invoice No.</td><td style="padding:8px 14px;font-weight:bold;">${escapeHtml(invoice.invoiceNumber)}</td></tr>
                <tr style="background:#fff;"><td style="padding:8px 14px;color:#6b7280;">Invoice Total</td><td style="padding:8px 14px;">${formatCurrency(total, currency)}</td></tr>
                <tr><td style="padding:8px 14px;color:#6b7280;">Amount Paid</td><td style="padding:8px 14px;font-weight:bold;color:#16a34a;">${formatCurrency(paidAmount, currency)}</td></tr>
                ${invoice.paymentMethod ? `<tr style="background:#fff;"><td style="padding:8px 14px;color:#6b7280;">Payment Method</td><td style="padding:8px 14px;">${escapeHtml(invoice.paymentMethod)}</td></tr>` : ""}
                ${invoice.paymentReference ? `<tr><td style="padding:8px 14px;color:#6b7280;">Reference</td><td style="padding:8px 14px;">${escapeHtml(invoice.paymentReference)}</td></tr>` : ""}
                ${invoice.paidAt ? `<tr style="background:#fff;"><td style="padding:8px 14px;color:#6b7280;">Payment Date</td><td style="padding:8px 14px;">${formatDate(invoice.paidAt)}</td></tr>` : ""}
                ${balance > 0 ? `<tr><td style="padding:8px 14px;color:#dc2626;font-weight:bold;">Balance Remaining</td><td style="padding:8px 14px;color:#dc2626;font-weight:bold;">${formatCurrency(balance, currency)}</td></tr>` : `<tr><td style="padding:8px 14px;color:#16a34a;font-weight:bold;">Status</td><td style="padding:8px 14px;color:#16a34a;font-weight:bold;">PAID IN FULL</td></tr>`}
              </table>
              <p style="margin:0;color:#374151;">Thank you for your prompt payment.<br /><strong>${companyName}</strong></p>
            </td>
          </tr>
          <tr>
            <td style="background:#f9fafb;padding:12px 28px;text-align:center;color:#9ca3af;font-size:12px;border-top:1px solid #e5e7eb;">
              ${companyName}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `Payment Receipt – ${invoice.invoiceNumber}`,
    ``,
    `Dear ${client?.name || "Client"},`,
    `We acknowledge receipt of your payment.`,
    ``,
    `Invoice No.:    ${invoice.invoiceNumber}`,
    `Invoice Total:  ${formatCurrency(total, currency)}`,
    `Amount Paid:    ${formatCurrency(paidAmount, currency)}`,
    invoice.paymentMethod   ? `Payment Method: ${invoice.paymentMethod}` : "",
    invoice.paymentReference ? `Reference:      ${invoice.paymentReference}` : "",
    invoice.paidAt           ? `Payment Date:   ${formatDate(invoice.paidAt)}` : "",
    balance > 0
      ? `Balance Due:    ${formatCurrency(balance, currency)}`
      : `Status:         PAID IN FULL`,
    ``,
    `Thank you for your business.`,
    companyName,
  ].filter(Boolean).join("\n");

  try {
    const transporter = buildCompanySmtpTransporter(profile);
    await transporter.sendMail({
      from: resolveCompanyMailSender(profile),
      ...clientMailRecipients(client, profile),
      subject,
      text,
      html,
      replyTo: profile?.replyTo || undefined,
    });
    return { success: true };
  } catch (err) {
    console.error("[clientEmailService] Failed to send receipt email:", err.message);
    return { success: false, reason: err.message };
  }
};

// Receipt for a ClientReceipt (one payment settling one or more invoices, possibly with WHT and an
// unapplied balance held as credit). Allocations must have their invoice populated (invoiceNumber).
export const sendClientReceiptEmail = async (receipt, client, company) => {
  if (!isEmailEnabled()) return { success: false, reason: "email_globally_disabled" };

  const profile = resolveEmailProfile(company);
  if (!profile) return { success: false, reason: "smtp_not_configured" };

  if (!invoiceEmailRecipients(client).to.length) return { success: false, reason: "client_email_missing" };

  const currency = receipt.currency || "KES";
  const companyName = escapeHtml(companyNameOf(company));
  const allocations = (receipt.allocations || []).filter((row) => row.status !== "reversed" && Number(row.amount) > 0);
  const whtIncome = Number(receipt.whtIncomeTax?.amount || 0);
  const whtVat = Number(receipt.whtVat?.amount || 0);
  const unapplied = Number(receipt.unappliedAmount || 0);
  const subject = `Payment Receipt – ${receipt.receiptNumber}`;

  const row = (label, value, strong = false) =>
    `<tr><td style="padding:8px 14px;color:#6b7280;min-width:150px;">${escapeHtml(label)}</td><td style="padding:8px 14px;${strong ? "font-weight:bold;" : ""}">${value}</td></tr>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Payment Receipt</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;font-size:14px;color:#111827;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 0;"><tr><td align="center">
    <table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #e5e7eb;">
      <tr><td style="background:#0B3B2E;padding:20px 28px;"><div style="color:#ffffff;font-size:18px;font-weight:bold;">${companyName}</div></td></tr>
      <tr><td style="padding:28px;">
        <div style="font-size:18px;font-weight:bold;color:#0B3B2E;margin-bottom:4px;">Payment Receipt ${escapeHtml(receipt.receiptNumber)}</div>
        <div style="color:#16a34a;font-size:13px;margin-bottom:20px;">Payment received — thank you!</div>
        <p style="margin:0 0 20px;">Dear ${escapeHtml(client?.name || "Client")},<br />We acknowledge receipt of your payment.</p>
        <table cellpadding="0" cellspacing="0" style="background:#f9fafb;border:1px solid #e5e7eb;width:100%;margin-bottom:16px;">
          ${row("Receipt No.", escapeHtml(receipt.receiptNumber), true)}
          ${row("Date", formatDate(receipt.receiptDate))}
          ${row("Amount Received", formatCurrency(receipt.amount, currency), true)}
          ${receipt.method ? row("Method", escapeHtml(String(receipt.method).replace(/_/g, " "))) : ""}
          ${receipt.reference ? row("Reference", escapeHtml(receipt.reference)) : ""}
          ${whtIncome > 0 ? row("Income Tax Withheld", formatCurrency(whtIncome, currency)) : ""}
          ${whtVat > 0 ? row("VAT Withheld", formatCurrency(whtVat, currency)) : ""}
        </table>
        ${allocations.length ? `<div style="font-weight:bold;margin-bottom:6px;">Applied to</div>
        <table cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;width:100%;margin-bottom:16px;">
          ${allocations.map((a) => row(a.invoice?.invoiceNumber || "Invoice", formatCurrency(a.amount, currency))).join("")}
        </table>` : ""}
        ${unapplied > 0 ? `<p style="margin:0 0 16px;color:#0B3B2E;">${formatCurrency(unapplied, currency)} is held on your account as credit for future invoices.</p>` : ""}
        <p style="margin:0;color:#374151;">Thank you for your business.<br /><strong>${companyName}</strong></p>
      </td></tr>
    </table>
  </td></tr></table>
</body>
</html>`;

  const text = [
    `Payment Receipt – ${receipt.receiptNumber}`,
    ``,
    `Dear ${client?.name || "Client"},`,
    `We acknowledge receipt of your payment.`,
    ``,
    `Date:     ${formatDate(receipt.receiptDate)}`,
    `Amount:   ${formatCurrency(receipt.amount, currency)}`,
    receipt.reference ? `Reference: ${receipt.reference}` : "",
    whtIncome > 0 ? `Income tax withheld: ${formatCurrency(whtIncome, currency)}` : "",
    whtVat > 0 ? `VAT withheld: ${formatCurrency(whtVat, currency)}` : "",
    ...allocations.map((a) => `Applied to ${a.invoice?.invoiceNumber || "invoice"}: ${formatCurrency(a.amount, currency)}`),
    unapplied > 0 ? `Held as credit: ${formatCurrency(unapplied, currency)}` : "",
    ``,
    companyName,
  ].filter(Boolean).join("\n");

  try {
    const transporter = buildCompanySmtpTransporter(profile);
    await transporter.sendMail({
      from: resolveCompanyMailSender(profile),
      ...clientMailRecipients(client, profile),
      subject,
      text,
      html,
      replyTo: profile?.replyTo || undefined,
    });
    return { success: true };
  } catch (err) {
    console.error("[clientEmailService] Failed to send client receipt email:", err.message);
    return { success: false, reason: err.message };
  }
};
