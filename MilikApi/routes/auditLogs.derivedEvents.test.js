import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import RentPayment from "../models/RentPayment.js";
import Tenant from "../models/Tenant.js";
import auditRouter from "./auditLogs.js";

const listLogs = routeHandler(auditRouter, "get", "/");
const oid = () => new mongoose.Types.ObjectId();
const winningIndex = (plan) => {
  const names = [];
  const walk = (stage) => {
    if (!stage) return;
    if (stage.indexName) names.push(stage.indexName);
    walk(stage.inputStage);
    (stage.inputStages || []).forEach(walk);
  };
  walk(plan.queryPlanner.winningPlan.queryPlan || plan.queryPlanner.winningPlan);
  return names;
};

describe("activity log derived events", () => {
  it("lists reversed receipts, terminations and unit transfers, read off small partial indexes", async () => {
    const company = await createTestCompany();
    const business = company._id;
    const admin = await createTestUser({ company, adminAccess: true });
    await Promise.all([RentPayment.syncIndexes(), Tenant.syncIndexes()]);

    const reversedAt = new Date(Date.now() - 3600_000);
    await RentPayment.collection.insertMany([
      { _id: oid(), business, receiptNumber: "RCT-9", amount: 500, isReversed: true, reversedAt, reversalReason: "typo", updatedAt: reversedAt },
      { _id: oid(), business, receiptNumber: "RCT-10", amount: 700, isReversed: false, updatedAt: new Date() },
    ]);
    const moved = new Date(Date.now() - 7200_000);
    await Tenant.collection.insertMany([
      { _id: oid(), business, name: "Gone Tenant", tenantCode: "T1", status: "terminated", terminationDate: moved, updatedAt: moved },
      { _id: oid(), business, name: "Mover", tenantCode: "T2", status: "active", unitTransferHistory: [{ _id: oid(), fromUnit: oid(), toUnit: oid(), effectiveDate: moved }], updatedAt: moved },
      { _id: oid(), business, name: "Stayer", tenantCode: "T3", status: "active", unitTransferHistory: [], updatedAt: moved },
    ]);

    const res = await callController(listLogs, { user: admin, query: { companyId: String(business) } });
    expect(res.statusCode).toBe(200);
    const byAction = Object.fromEntries(res.payload.logs.map((log) => [log.action, log]));
    expect(byAction["receipts.reverse"]).toMatchObject({ targetName: "RCT-9", metadata: { amount: 500, reason: "typo" } });
    expect(byAction["tenants.terminate"]).toMatchObject({ targetName: "Gone Tenant" });
    expect(byAction["tenants.transfer_unit"]).toMatchObject({ targetName: "Mover" });
    expect(res.payload.logs).toHaveLength(3);

    const receiptPlan = await RentPayment.find({ business, isReversed: true, reversedAt: { $ne: null } })
      .sort({ reversedAt: -1, updatedAt: -1 }).limit(100).explain("queryPlanner");
    expect(winningIndex(receiptPlan)).toContain("business_1_reversedAt_-1_updatedAt_-1");
    const transferPlan = await Tenant.find({ business, "unitTransferHistory.0": { $exists: true } })
      .sort({ updatedAt: -1 }).limit(100).explain("queryPlanner");
    expect(winningIndex(transferPlan)).toContain("business_1_updatedAt_-1");
  });
});
