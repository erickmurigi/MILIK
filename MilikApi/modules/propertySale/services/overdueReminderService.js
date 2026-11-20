// The actual "send a reminder for this schedule item" logic — factored out of scheduleController.js's
// sendReminders so the exact same message-building/send behavior can be driven either by a staff
// member's manual click (sendReminders, itemIds they chose) or by the daily cron in server.js
// (sendOverdueScheduleReminders, every overdue item business-wide) — the two must never drift apart.
import SalePaymentSchedule from "../models/SalePaymentSchedule.js";
import SaleSettings from "../models/SaleSettings.js";
import Company from "../../../models/Company.js";
import { sendAdHocSms, sendAdHocEmail } from "../../../services/communicationService.js";
import { getRawSmsProfiles, getPrimarySmsProfile, getRawEmailProfiles, getPrimaryEmailProfile } from "../../../utils/companyModules.js";
import { isEmailEnabled } from "../../../utils/smtpMailer.js";

// Which channel(s) this business can actually send through right now — an enabled SMS profile, an
// enabled email profile (and email sending not globally disabled). Used to resolve "auto" and to skip
// a channel outright rather than attempt-and-catch a send that was always going to no-op/fail (e.g. a
// company with only email configured must never spend a cycle on a doomed SMS attempt).
export const resolveConfiguredChannels = async (business) => {
  const company = await Company.findById(business).select("communication").lean();
  const comm = company?.communication || {};
  const smsProfile = getPrimarySmsProfile(getRawSmsProfiles(comm), comm.defaultSmsProfileId || null);
  const emailProfile = getPrimaryEmailProfile(getRawEmailProfiles(comm), comm.defaultEmailProfileId || null);
  return {
    sms: Boolean(smsProfile?.enabled),
    email: comm.emailEnabled !== false && isEmailEnabled() && Boolean(emailProfile?.enabled),
  };
};

// Same two-line status flip scheduleController.js's own recomputeBusinessStatuses does, duplicated
// here (not imported) since it's two lines and importing it would pull in that whole controller.
const recomputeOverdueStatuses = async (business) => {
  const now = new Date();
  await SalePaymentSchedule.updateMany({ business, status: "upcoming", dueDate: { $lt: now } }, { $set: { status: "overdue" } });
};

const startOfTodayUTC = () => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d; };
const endOfTodayUTC = () => { const d = startOfTodayUTC(); d.setUTCDate(d.getUTCDate() + 1); return d; };
// Whether an item's due date falls today — used to word the reminder as "due today" rather than
// "was due on" (a buyer should be told about a payment the day it's due, not only once it's late).
const isDueToday = (dueDate) => {
  const d = new Date(dueDate);
  return d >= startOfTodayUTC() && d < endOfTodayUTC();
};

const fmtKES = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => new Date(d).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" });

// `items` must already be populated the same way sendReminders populates them: deal -> dealNumber,
// listing.title, buyer.fullName/phone/email.
//
// `channel` is what was requested ("sms" | "email" | "both" | "auto"). `availableChannels` (only
// resolved for the automatic cron path, via resolveConfiguredChannels) is which of those this
// business can actually send through right now — when given, a channel is only attempted if it's
// BOTH requested and configured, so an unconfigured channel is skipped outright rather than attempted
// and caught. The manual staff-triggered endpoint doesn't pass it (channel is never "auto" there,
// staff picked it deliberately) — unchanged behavior, same as before this channel-safety pass.
export const sendRemindersForItems = async (business, items, { channel = "sms", customMessage = "", availableChannels = null } = {}) => {
  let sent = 0, failed = 0, skipped = 0;
  const errors = [];

  const smsRequested   = channel === "sms"   || channel === "both" || (channel === "auto" && availableChannels?.sms);
  const emailRequested = channel === "email" || channel === "both" || (channel === "auto" && availableChannels?.email);
  const trySms   = availableChannels ? smsRequested   && availableChannels.sms   : smsRequested;
  const tryEmail = availableChannels ? emailRequested && availableChannels.email : emailRequested;

  if (!trySms && !tryEmail) return { sent: 0, failed: 0, skipped: items.length, total: items.length, errors: [] };

  await Promise.all(items.map(async (item) => {
    const buyer    = item.deal?.buyer;
    const dealNo   = item.deal?.dealNumber || "—";
    const property = item.deal?.listing?.title || "property";
    // Only the part still outstanding — a partially-linked installment (item.amountPaid > 0, status
    // left exactly as it was per scheduleController.js's linkPaymentToSchedule) must never be reminded
    // about its full original amount once some of it has already come in.
    const amount   = fmtKES(Math.max(0, Number(item.expectedAmount || 0) - Number(item.amountPaid || 0)));
    const due      = fmtDate(item.dueDate);
    const label    = item.description || `Installment ${item.installmentNumber}`;

    if (!(trySms && buyer?.phone) && !(tryEmail && buyer?.email)) { skipped++; return; }

    const message = customMessage || (isDueToday(item.dueDate)
      ? `Dear ${buyer?.fullName || "Client"}, your payment of ${amount} for ${property} (Deal ${dealNo} — ${label}) is due today (${due}). Please ensure timely payment. Thank you.`
      : `Dear ${buyer?.fullName || "Client"}, your payment of ${amount} for ${property} (Deal ${dealNo} — ${label}) was due on ${due}. Please contact us to arrange payment. Thank you.`);

    try {
      if (trySms && buyer?.phone) {
        await sendAdHocSms({ businessId: business, phone: buyer.phone, body: message, templateKey: "sale_reminder" });
      }
      if (tryEmail && buyer?.email) {
        await sendAdHocEmail({
          businessId: business, to: buyer.email,
          subject: `Payment Reminder — ${dealNo}`,
          bodyText: message,
        });
      }
      sent++;
    } catch (e) {
      failed++;
      errors.push({ itemId: item._id, error: e?.message });
    }
  }));

  return { sent, failed, skipped, total: items.length, errors };
};

// Business-wide: every currently-overdue schedule item PLUS every item due today (not yet overdue) —
// a buyer should hear about a payment on the day it's due, not only once it's late. No staff selection
// and no agent/advocate scoping (the cron runs as the system, not as any one user) — used by the daily
// cron. `channel` is the company's SaleSettings.autoOverdueReminders.channel ("auto" by default) —
// "auto" resolves against resolveConfiguredChannels so a company with only one channel set up never
// attempts the other.
export const sendOverdueScheduleReminders = async (business, { channel = "auto" } = {}) => {
  await recomputeOverdueStatuses(business);
  const items = await SalePaymentSchedule.find({
    business,
    status: { $in: ["upcoming", "overdue"] },
    dueDate: { $lt: endOfTodayUTC() },
  })
    .populate({
      path: "deal",
      select: "dealNumber agreedPrice",
      populate: [
        { path: "listing", select: "title" },
        { path: "buyer",   select: "fullName phone email" },
      ],
    })
    .lean();
  if (!items.length) return { sent: 0, failed: 0, skipped: 0, total: 0, errors: [] };
  const availableChannels = await resolveConfiguredChannels(business);
  return sendRemindersForItems(business, items, { channel, availableChannels });
};

// Every business that has opted in (SaleSettings.autoOverdueReminders.enabled: true) — the daily
// cron's entry point. Off by default for everyone (see SaleSettings.js) so this never fires until a
// company explicitly turns it on in Settings.
export const processAllOverdueReminders = async () => {
  const settingsDocs = await SaleSettings.find({ "autoOverdueReminders.enabled": true }).select("business autoOverdueReminders").lean();
  const results = [];
  for (const doc of settingsDocs) {
    const business = doc.business;
    try {
      const result = await sendOverdueScheduleReminders(business, { channel: doc.autoOverdueReminders?.channel || "auto" });
      results.push({ business: String(business), ...result });
    } catch (err) {
      results.push({ business: String(business), error: err?.message });
    }
  }
  return results;
};
