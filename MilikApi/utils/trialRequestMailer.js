import {
  buildSmtpTransporter,
  hasSmtpConfig,
  resolveMailSender,
  resolvePrimaryNotificationRecipient,
} from "./smtpMailer.js";

function buildMailUnavailableResponse(error) {
  return {
    attempted: false,
    sent: false,
    skipped: true,
    error,
  };
}

function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function sendTrialRequestNotification(trialRequest) {
  if (!hasSmtpConfig()) {
    return buildMailUnavailableResponse("SMTP environment variables are incomplete");
  }

  const to = resolvePrimaryNotificationRecipient();
  if (!to) {
    return buildMailUnavailableResponse("No notification recipient is configured for trial requests");
  }

  const transporter = buildSmtpTransporter();
  const from = resolveMailSender("TRIAL_FROM_EMAIL");
  const company = trialRequest?.company || "Not provided";
  const phone = trialRequest?.phone || "Not provided";
  const role = trialRequest?.role === "landlord" ? "Landlord" : "Property Manager";
  const portfolioSize = trialRequest?.portfolioSize || "Not provided";
  const city = trialRequest?.city || "Not provided";
  const country = trialRequest?.country || "Not provided";
  const notes = trialRequest?.notes || "Not provided";
  const cameFrom = trialRequest?.rawPayload?.cameFrom || "Not recorded";
  const moduleLabels = {
    property_management: "Property Management",
    car_wash: "Car Wash",
    human_resources: "Human Resources",
    inventory_pos: "Inventory & POS",
    property_sales: "Property Sales",
    accounting: "Accounting",
    client_billing: "Client Billing",
    legal: "Milik Legal",
    listings: "Listings",
  };
  const selectedModulesText = Array.isArray(trialRequest?.selectedModules) && trialRequest.selectedModules.length > 0
    ? trialRequest.selectedModules.map((m) => moduleLabels[m] || m).join(", ")
    : "Not specified";

  const subject = `New Milik demo request - ${trialRequest?.name || "Unknown lead"}`;

  const text = [
    "A new Milik demo/free trial request was submitted.",
    "",
    `Name: ${trialRequest?.name || ""}`,
    `Email: ${trialRequest?.email || ""}`,
    `Phone: ${phone}`,
    `Company: ${company}`,
    `Modules Selected: ${selectedModulesText}`,
    `Role: ${role}`,
    `Portfolio Size: ${portfolioSize}`,
    `City: ${city}`,
    `Country: ${country}`,
    `Notes: ${notes}`,
    `Came from: ${cameFrom}`,
    `Submitted At: ${new Date().toISOString()}`,
  ].join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 720px;">
      <h2 style="margin: 0 0 16px; color: #0B3B2E;">New Milik Demo Request</h2>
      <table cellpadding="8" cellspacing="0" border="0" style="border-collapse: collapse; width: 100%; max-width: 680px;">
        <tr><td style="font-weight: 700; width: 180px;">Name</td><td>${escHtml(trialRequest?.name)}</td></tr>
        <tr><td style="font-weight: 700;">Email</td><td>${escHtml(trialRequest?.email)}</td></tr>
        <tr><td style="font-weight: 700;">Phone</td><td>${escHtml(phone)}</td></tr>
        <tr><td style="font-weight: 700;">Company</td><td>${escHtml(company)}</td></tr>
        <tr style="background:#f0fdf4;"><td style="font-weight: 700;">Modules Selected</td><td style="font-weight:600;color:#0B3B2E;">${escHtml(selectedModulesText)}</td></tr>
        <tr><td style="font-weight: 700;">Role</td><td>${escHtml(role)}</td></tr>
        <tr><td style="font-weight: 700;">Portfolio Size</td><td>${escHtml(portfolioSize)}</td></tr>
        <tr><td style="font-weight: 700;">City</td><td>${escHtml(city)}</td></tr>
        <tr><td style="font-weight: 700;">Country</td><td>${escHtml(country)}</td></tr>
        <tr><td style="font-weight: 700;">Notes</td><td>${escHtml(notes)}</td></tr>
        <tr style="background:#fff7ed;"><td style="font-weight: 700;">Came from</td><td>${escHtml(cameFrom)}</td></tr>
      </table>
    </div>
  `;

  try {
    await transporter.sendMail({
      from,
      to,
      subject,
      text,
      html,
      replyTo: trialRequest?.email || undefined,
    });
  } catch (mailErr) {
    return { attempted: true, sent: false, skipped: false, error: mailErr.message };
  }

  return { attempted: true, sent: true, skipped: false, error: null, recipient: to };
}

// The visitor's copy: a plain, friendly "we've got your request", so nobody wonders whether the form worked.
export async function sendTrialConfirmation(trialRequest) {
  const to = String(trialRequest?.email || "").trim();
  if (!to) return buildMailUnavailableResponse("No visitor email");
  if (!hasSmtpConfig()) return buildMailUnavailableResponse("SMTP environment variables are incomplete");

  const transporter = buildSmtpTransporter();
  const from = resolveMailSender("TRIAL_FROM_EMAIL");
  const firstName = String(trialRequest?.name || "").trim().split(/\s+/)[0] || "there";
  const phone = "0790 607 640";
  const whatsapp = "https://wa.me/254790607640?text=Hello%20Milik%2C%20I%20just%20booked%20a%20demo.";
  const subject = "We've got your Milik demo request";

  const text = [
    `Hi ${firstName},`,
    "",
    "Thank you for asking for a Milik demo. Your request has reached our team.",
    "",
    "What happens next:",
    "1. We call you to agree a time that suits you.",
    "2. We show you Milik working on a setup like your business, and answer every question.",
    "3. If it fits, we help you move your records in and train your team.",
    "",
    `Want to talk sooner? Call or WhatsApp us on ${phone}: ${whatsapp}`,
    "",
    "The Milik team",
    "Milik Software Limited",
  ].join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #10221C; max-width: 600px;">
      <div style="background:#0B3B2E; padding:18px 24px; border-bottom:4px solid #F85A00;">
        <span style="color:#fff; font-size:20px; font-weight:700;">Milik</span>
      </div>
      <div style="padding:24px; border:1px solid #D9E1DC; border-top:0;">
        <p style="margin:0 0 14px;">Hi ${escHtml(firstName)},</p>
        <p style="margin:0 0 14px;">Thank you for asking for a Milik demo. Your request has reached our team.</p>
        <p style="margin:0 0 6px; font-weight:700;">What happens next</p>
        <ol style="margin:0 0 18px; padding-left:20px;">
          <li>We call you to agree a time that suits you.</li>
          <li>We show you Milik working on a setup like your business, and answer every question.</li>
          <li>If it fits, we help you move your records in and train your team.</li>
        </ol>
        <p style="margin:0 0 18px;">Want to talk sooner? Call or WhatsApp us on <b>${phone}</b>.</p>
        <a href="${whatsapp}" style="display:inline-block; background:#F85A00; color:#fff; text-decoration:none; font-weight:700; padding:12px 20px;">Chat on WhatsApp</a>
        <p style="margin:24px 0 0; color:#4B5D55; font-size:14px;">The Milik team<br />Milik Software Limited</p>
      </div>
    </div>
  `;

  try {
    await transporter.sendMail({ from, to, subject, text, html, replyTo: resolvePrimaryNotificationRecipient() || undefined });
  } catch (mailErr) {
    return { attempted: true, sent: false, skipped: false, error: mailErr.message };
  }
  return { attempted: true, sent: true, skipped: false, error: null };
}

export default sendTrialRequestNotification;
