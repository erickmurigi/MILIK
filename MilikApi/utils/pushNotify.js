import { Expo } from "expo-server-sdk";
import PushToken from "../models/PushToken.js";
import User from "../models/User.js";

const expo = new Expo();

// Expo accepts a message first (a "ticket") and only learns later whether Google/Apple delivered
// it (a "receipt"). Wrong FCM credentials, for example, only show up in the receipt. Both were
// silently dropped before, which is why a broken setup could go unnoticed; every failure is now
// logged with Expo's reason so it shows in the server log (pm2 logs).
const logPushError = (stage, token, detail) => {
  console.error(`[Push] ${stage} error for ${String(token).slice(0, 26)}…: ${detail?.details?.error || ""} ${detail?.message || ""}`.trim());
};

const checkReceiptsLater = (ticketIds, tokenByTicket, delayMs = 15000) => {
  if (!ticketIds.length) return;
  setTimeout(async () => {
    const dead = [];
    for (const chunk of expo.chunkPushNotificationReceiptIds(ticketIds)) {
      try {
        const receipts = await expo.getPushNotificationReceiptsAsync(chunk);
        for (const [id, receipt] of Object.entries(receipts)) {
          if (receipt.status !== "error") continue;
          logPushError("Receipt", tokenByTicket.get(id), receipt);
          if (receipt.details?.error === "DeviceNotRegistered") dead.push(tokenByTicket.get(id));
        }
      } catch (err) {
        console.error("[Push] Receipt check failed:", err?.message || err);
      }
    }
    if (dead.length) await PushToken.deleteMany({ token: { $in: dead.filter(Boolean) } }).catch(() => {});
  }, delayMs).unref?.();
};

// Fire-and-forget by design — a notification failing to send must never break the business
// flow that triggered it (a payment posting, a lead being created, etc.), same spirit as the
// SMS senders elsewhere in the codebase.
export const sendPushToUsers = async (userIds, { title, body, data = {} } = {}) => {
  try {
    const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
    if (!ids.length || !title || !body) return;

    // A switched-off user's phone stays registered, but must not keep receiving company activity
    const active = await User.find({ _id: { $in: ids }, isActive: { $ne: false } }).distinct("_id");
    const tokenDocs = await PushToken.find({ user: { $in: active } }).select("token user").lean();
    if (!tokenDocs.length) return;

    const messages = [];
    for (const { token } of tokenDocs) {
      if (!Expo.isExpoPushToken(token)) continue;
      messages.push({ to: token, sound: "default", title, body, data });
    }
    if (!messages.length) return;

    const chunks = expo.chunkPushNotifications(messages);
    const deadTokens = [];
    const ticketIds = [];
    const tokenByTicket = new Map();

    for (const chunk of chunks) {
      try {
        const tickets = await expo.sendPushNotificationsAsync(chunk);
        tickets.forEach((ticket, i) => {
          if (ticket.status === "error") {
            logPushError("Send", chunk[i].to, ticket);
            if (ticket.details?.error === "DeviceNotRegistered") deadTokens.push(chunk[i].to);
          } else if (ticket.id) {
            ticketIds.push(ticket.id);
            tokenByTicket.set(ticket.id, chunk[i].to);
          }
        });
      } catch (err) {
        console.error("[Push] Chunk send failed:", err?.message || err);
      }
    }
    checkReceiptsLater(ticketIds, tokenByTicket);

    if (deadTokens.length) {
      await PushToken.deleteMany({ token: { $in: deadTokens } }).catch(() => {});
    }
  } catch (err) {
    console.error("[Push] sendPushToUsers failed:", err?.message || err);
  }
};

// Users of a company who can see a given module — the stand-in for "the relevant staff
// member" wherever a record has no single assigned owner (properties have no per-property
// manager field; most modules are role/access based, not individually assigned).
// Company admins see every module without their module ticks being set, so they were never
// notified; they are included now. Milik's own admins (superAdminAccess) are not: they can open
// every client company and must not get every client's payments on their phone.
export const resolveUsersWithModuleAccess = async (companyId, moduleKey, levels = ["View only", "Full access"]) => {
  if (!companyId || !moduleKey) return [];
  const users = await User.find({
    isActive: true,
    $or: [
      { company: companyId, [`moduleAccess.${moduleKey}`]: { $in: levels } },
      {
        companyAssignments: {
          $elemMatch: { company: companyId, [`moduleAccess.${moduleKey}`]: { $in: levels } },
        },
      },
      {
        adminAccess: true,
        superAdminAccess: { $ne: true },
        $or: [{ company: companyId }, { accessibleCompanies: companyId }, { "companyAssignments.company": companyId }],
      },
    ],
  }).select("_id").lean();
  return users.map((u) => String(u._id));
};

// Every active user tied to a company — used where there's no finer-grained signal to
// target on (e.g. carwash access is rights-based, not a single moduleAccess flag).
export const resolveActiveCompanyUsers = async (companyId) => {
  if (!companyId) return [];
  const users = await User.find({
    isActive: true,
    $or: [{ company: companyId }, { accessibleCompanies: companyId }],
  }).select("_id").lean();
  return users.map((u) => String(u._id));
};

// Car wash is branch-staffed (User.companyAssignments[].carwashBranch) — prefer the users
// pinned to this job's branch; fall back to every active user of the company when the
// branch isn't staffed (single-branch setups, or a job with no branch set).
export const resolveCarwashRecipients = async (companyId, branchId) => {
  if (branchId) {
    const branchUsers = await User.find({
      isActive: true,
      companyAssignments: { $elemMatch: { company: companyId, carwashBranch: branchId } },
    }).select("_id").lean();
    if (branchUsers.length) return branchUsers.map((u) => String(u._id));
  }
  return resolveActiveCompanyUsers(companyId);
};

// "Send test notification" in the mobile app: sends to every device registered for this user and
// waits for Expo's delivery receipts, so the app can say exactly what went wrong, if anything.
// When the app passes its own token, only that phone is tested, so "delivered" means this phone
// (older app builds send none and test every phone on the account, as before).
export const sendTestPush = async (userId, { token } = {}) => {
  const onlyThisPhone = typeof token === "string" && token.length > 0;
  const filter = onlyThisPhone ? { user: userId, token } : { user: userId };
  const tokens = await PushToken.find(filter).select("token platform updatedAt").lean();
  const devices = tokens.filter((t) => Expo.isExpoPushToken(t.token));
  if (!devices.length) {
    return {
      devices: 0, sent: 0, delivered: 0,
      errors: [onlyThisPhone
        ? "This phone is not registered for notifications on your account yet."
        : "This account has no phone registered for notifications."],
    };
  }

  const messages = devices.map((d) => ({
    to: d.token, sound: "default", title: "Milik test notification",
    body: "Notifications are working on this phone.", data: { type: "test" },
  }));
  const errors = [];
  const ticketIds = [];
  for (const chunk of expo.chunkPushNotifications(messages)) {
    const tickets = await expo.sendPushNotificationsAsync(chunk);
    tickets.forEach((t, i) => {
      if (t.status === "error") { errors.push(t.details?.error || t.message); logPushError("Test send", chunk[i].to, t); }
      else if (t.id) ticketIds.push(t.id);
    });
  }
  // Receipts are usually ready within a few seconds.
  await new Promise((r) => setTimeout(r, 6000));
  let delivered = 0;
  for (const chunk of expo.chunkPushNotificationReceiptIds(ticketIds)) {
    const receipts = await expo.getPushNotificationReceiptsAsync(chunk).catch(() => ({}));
    for (const r of Object.values(receipts)) {
      if (r.status === "ok") delivered += 1;
      else { errors.push(r.details?.error || r.message); logPushError("Test receipt", "", r); }
    }
  }
  return { devices: devices.length, sent: ticketIds.length, delivered, errors };
};
