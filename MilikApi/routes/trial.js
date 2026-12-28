import express from "express";
import TrialRequest from "../models/TrialRequest.js";
import { sendTrialRequestNotification, sendTrialConfirmation } from "../utils/trialRequestMailer.js";
import { syncTrialRequestsToLeads } from "../services/trialLeadService.js";

const router = express.Router();

function normalizeEmail(value = "") {
  return String(value || "").trim().toLowerCase();
}

function normalizeText(value = "") {
  return String(value || "").trim();
}

const BLOCKED_TLDS = new Set(["local", "internal", "test", "invalid", "localhost", "example"]);

function isValidEmail(value = "") {
  const email = String(value || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return false;
  const tld = email.split(".").pop().toLowerCase();
  return !BLOCKED_TLDS.has(tld);
}

function isValidPhone(value = "") {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length >= 7;
}

function isValidName(value = "") {
  const name = String(value || "").trim();
  return name.length >= 3 && /\S/.test(name);
}

// Where the visitor came from, as the website recorded it on their first visit (src/site/tracking.js):
// ad tags, the referring site and the page they landed on. One short line for the email and the CRM lead.
const clip = (value, max = 120) => String(value || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, max);
export function describeVisitSource(visit) {
  if (!visit || typeof visit !== "object") return "";
  const source = clip(visit.utm_source, 60);
  const medium = clip(visit.utm_medium, 60);
  let host = "";
  try { host = visit.referrer ? new URL(String(visit.referrer)).hostname.replace(/^www\./, "") : ""; } catch { host = ""; }
  const channel = visit.gclid ? "Google Ads"
    : visit.fbclid ? "Facebook / Instagram ad"
    : source ? [source, medium].filter(Boolean).join(" / ")
    : /(^|\.)google\./.test(host) ? "Google search"
    : /(^|\.)bing\.com$/.test(host) ? "Bing search"
    : /facebook\.com$|instagram\.com$/.test(host) ? "Facebook / Instagram"
    : /linkedin\.com$/.test(host) ? "LinkedIn"
    : host || "Direct visit";
  return [
    channel,
    visit.utm_campaign && `campaign: ${clip(visit.utm_campaign, 80)}`,
    visit.utm_term && `searched: ${clip(visit.utm_term, 80)}`,
    visit.landing && `first page: ${clip(visit.landing, 120)}`,
  ].filter(Boolean).join(" · ");
}

router.post("/", async (req, res) => {
  try {
    const payload = req.body || {};
    const name = normalizeText(payload.name).slice(0, 120);
    const email = normalizeEmail(payload.email);
    const phone = normalizeText(payload.phone).slice(0, 30);
    const company =
      normalizeText(payload.company) ||
      normalizeText(payload.companyName) ||
      normalizeText(payload.businessName);
    const companyName = company.slice(0, 160);
    const role = ["property_manager", "landlord"].includes(normalizeText(payload.role))
      ? normalizeText(payload.role)
      : "property_manager";
    const portfolioSize = normalizeText(payload.portfolioSize).slice(0, 60);
    const city = normalizeText(payload.city).slice(0, 80);
    const country = normalizeText(payload.country).slice(0, 80) || "Kenya";
    const notes = normalizeText(payload.notes).slice(0, 2000);
    const cameFrom = describeVisitSource(payload.visit);

    const VALID_MODULES = new Set([
      "property_management", "car_wash", "human_resources", "inventory_pos", "property_sales",
      "client_billing",
      "legal",
    ]);
    const selectedModules = Array.isArray(payload.modules)
      ? payload.modules.filter((m) => VALID_MODULES.has(String(m).trim()))
      : [];

    if (!isValidName(name)) {
      return res.status(400).json({ success: false, message: "Please provide your full name (at least 3 characters)" });
    }

    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, message: "Please provide a valid business email address" });
    }

    if (!isValidPhone(phone)) {
      return res.status(400).json({ success: false, message: "Please provide a valid phone number" });
    }

    const updateFields = {
      name, phone, company: companyName, role,
      portfolioSize, city, country, notes,
      // what was submitted, limited to the form's own fields — never the raw body of a public form
      // (any keys, any size, including ones Mongo would read as operators)
      rawPayload: Object.fromEntries(
        Object.entries({ name, email, phone, company: companyName, role, portfolioSize, city, country, notes, modules: selectedModules.join(","), source: normalizeText(payload.source), page: normalizeText(payload.page), cameFrom })
          .filter(([, value]) => value)
          .map(([key, value]) => [key, String(value).slice(0, 2000)])
      ),
    };
    if (selectedModules.length > 0) updateFields.selectedModules = selectedModules;

    // Atomic upsert — avoids E11000 duplicate key errors from race conditions or
    // retried submissions. $setOnInsert keeps status/email unchanged on updates.
    const before = await TrialRequest.findOne({ email }, { _id: 1 }).lean();
    const trial = await TrialRequest.findOneAndUpdate(
      { email },
      {
        $set: updateFields,
        $setOnInsert: { email, status: "pending" },
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );

    const isNew = !before;
    // into Milik's Sales CRM as a lead (never delays or fails the visitor's submission)
    syncTrialRequestsToLeads({ trialIds: [trial._id], resubmitted: !isNew })
      .catch((err) => console.error("[trial] lead sync failed:", err?.message || err));
    // delivery diagnostics stay in the server log: they describe Milik's mail setup, not the visitor's request
    const emailNotification = await sendTrialRequestNotification(trial).catch((err) => ({ sent: false, error: err?.message || String(err) }));
    if (emailNotification?.error) console.error("[trial] notification email failed:", emailNotification.error);
    // the visitor's own "we've got it" email: first request only, so the public form can't be used to
    // send the same address mail over and over (the route is rate-limited as well)
    if (isNew) {
      sendTrialConfirmation(trial)
        .then((r) => { if (r?.error) console.error("[trial] confirmation email failed:", r.error); })
        .catch((err) => console.error("[trial] confirmation email failed:", err?.message || err));
    }

    return res.status(isNew ? 201 : 200).json({
      success: true,
      message: "Your request has been received. Our team will reach out shortly.",
      trialRequestId: trial._id,
    });
  } catch (error) {
    console.error("Trial request error:", error);
    const isClientError = error?.status === 400 || error?.isValidation === true;
    return res.status(isClientError ? 400 : 500).json({
      success: false,
      message: isClientError
        ? error.message
        : "An unexpected error occurred. Please try again.",
    });
  }
});

export default router;
