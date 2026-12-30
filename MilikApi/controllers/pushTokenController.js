import mongoose from "mongoose";
import PushToken from "../models/PushToken.js";
import { createError } from "../utils/error.js";
import { sendTestPush } from "../utils/pushNotify.js";

export const registerPushToken = async (req, res, next) => {
  try {
    const { token, platform } = req.body || {};
    if (!token || typeof token !== "string") return next(createError(400, "token is required"));

    const userId = req.user?.id || req.user?._id;
    const companyId = req.userCompany || req.user?.company?._id || req.user?.company;
    if (!userId || !companyId) return next(createError(401, "You are not authenticated!"));
    // the Milik system admin ("milik-admin") is not a company user, so it has no phone to push to
    if (!mongoose.isValidObjectId(String(userId)) || !mongoose.isValidObjectId(String(companyId?._id || companyId))) {
      return res.status(200).json({ success: false, skipped: true, reason: "Push notifications are for company users only" });
    }

    await PushToken.findOneAndUpdate(
      { token },
      { token, user: userId, company: companyId, platform: platform === "ios" ? "ios" : "android", lastSeenAt: new Date() },
      { upsert: true, new: true }
    );

    res.status(200).json({ success: true });
  } catch (err) {
    next(err);
  }
};

export const unregisterPushToken = async (req, res, next) => {
  try {
    const { token } = req.body || {};
    // must be text: this route is open, and { $ne: null } would match every phone
    if (!token || typeof token !== "string") return next(createError(400, "token is required"));
    await PushToken.deleteOne({ token });
    res.status(200).json({ success: true });
  } catch (err) {
    next(err);
  }
};

export const testPush = async (req, res, next) => {
  try {
    const userId = req.user?.id || req.user?._id;
    if (!userId) return next(createError(401, "You are not authenticated!"));
    res.status(200).json({ success: true, ...(await sendTestPush(userId, { token: req.body?.token })) });
  } catch (err) {
    next(err);
  }
};
