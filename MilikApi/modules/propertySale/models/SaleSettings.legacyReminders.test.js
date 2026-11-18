// Regression: a SaleSettings record holding the legacy boolean `autoOverdueReminders: false` made every
// settings save on that company fail validation. The model now heals the value before validating.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import SaleSettings from "./SaleSettings.js";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import { updateSalesTargets } from "../controllers/settingsController.js";

const insertRaw = (doc) => SaleSettings.collection.insertOne({ createdAt: new Date(), updatedAt: new Date(), ...doc });

describe("SaleSettings legacy autoOverdueReminders", () => {
  it("lets an unrelated setting save when the stored value is a bare boolean", async () => {
    const company = await createTestCompany();
    const user = await createTestUser({ company });
    await insertRaw({ business: new mongoose.Types.ObjectId(String(company._id)), autoOverdueReminders: false });

    const res = await callController(updateSalesTargets, { user, body: { monthlyRevenue: 1_000_000, annualRevenue: "" } });

    expect(res.payload.settings.salesTargets.monthlyRevenue).toBe(1_000_000);
    const stored = await SaleSettings.collection.findOne({ business: new mongoose.Types.ObjectId(String(company._id)) });
    expect(stored.autoOverdueReminders).toEqual({ enabled: false, channel: "auto" });
  });

  it("keeps a legacy `true` switched on and repairs an invalid channel", async () => {
    const legacyOn = await SaleSettings.findById((await insertRaw({ business: new mongoose.Types.ObjectId(), autoOverdueReminders: true })).insertedId);
    await legacyOn.save();
    expect((await SaleSettings.collection.findOne({ _id: legacyOn._id })).autoOverdueReminders).toEqual({ enabled: true, channel: "auto" });

    const badChannel = await SaleSettings.findById((await insertRaw({ business: new mongoose.Types.ObjectId(), autoOverdueReminders: { enabled: true, channel: false } })).insertedId);
    await badChannel.save();
    expect((await SaleSettings.collection.findOne({ _id: badChannel._id })).autoOverdueReminders).toEqual({ enabled: true, channel: "auto" });
  });

  it("leaves a valid value untouched", async () => {
    const s = await SaleSettings.create({ business: new mongoose.Types.ObjectId(), autoOverdueReminders: { enabled: true, channel: "email" } });
    expect((await SaleSettings.collection.findOne({ _id: s._id })).autoOverdueReminders).toEqual({ enabled: true, channel: "email" });
  });
});
