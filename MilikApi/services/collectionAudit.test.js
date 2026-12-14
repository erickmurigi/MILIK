// Manual assign / ignore / restore on a bank or paybill collection records who did it:
// the assigner's name on the row (shown as the ✎ tag) and an Audit Log entry for every action.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { assignTenantToCoopCollection, ignoreCoopCollection, unignoreCoopCollection } from "../controllers/propertyController/coopB2BCollections.js";
import { assignTenantToKcbCollection } from "../controllers/propertyController/kcbCollections.js";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestUser } from "../test/factories.js";
import CoopCollection from "../models/CoopCollection.js";
import KcbCollection from "../models/KcbCollection.js";
import Tenant from "../models/Tenant.js";
import AuditLog from "../models/AuditLog.js";

// No unit: auto-receipt skips, so the test stays on the assignment itself.
const addTenant = (company) =>
  Tenant.collection.insertOne({ business: company._id, name: "AGNES WAIRIMU", tenantCode: "TT0005", createdAt: new Date() })
    .then((r) => ({ _id: r.insertedId }));

describe("manual collection actions record the user", () => {
  it("Co-op assign stamps the user's name and logs assign, ignore and restore", async () => {
    const company = await createTestCompany();
    const user = await createTestUser({ company });
    const tenant = await addTenant(company);
    const row = await CoopCollection.create({ business: company._id, transactionReferenceCode: "COOP-AUD-1", amount: 1, transactionDate: new Date() });

    const assigned = await callController(assignTenantToCoopCollection, { params: { id: String(row._id) }, body: { tenantId: String(tenant._id) }, user });
    expect(assigned.statusCode).toBe(200);
    expect(assigned.payload.data.metadata.manualAssignment.assignedByName).toBe("User Test");
    expect(String(assigned.payload.data.metadata.manualAssignment.assignedBy)).toBe(user.id);

    await callController(ignoreCoopCollection, { params: { id: String(row._id) }, user });
    await callController(unignoreCoopCollection, { params: { id: String(row._id) }, user });

    const logs = await AuditLog.find({ company: company._id }).sort({ createdAt: 1 }).lean();
    expect(logs.map((l) => l.action)).toEqual(["collections.assign", "collections.ignore", "collections.restore"]);
    expect(logs[0].actorName).toBe("User Test");
    expect(String(logs[0].actor)).toBe(user.id);
    expect(logs[0].message).toContain("COOP-AUD-1");
    expect(logs[0].message).toContain("TT0005");
    expect(logs[0].metadata.channel).toBe("Co-op");
  });

  it("KCB assign by a Milik admin shows MILIK ADMIN", async () => {
    const company = await createTestCompany();
    const tenant = await addTenant(company);
    const row = await KcbCollection.create({ business: company._id, transactionReference: "KCB-AUD-1", amount: 5, transactionDate: new Date() });

    const result = await callController(assignTenantToKcbCollection, {
      params: { id: String(row._id) }, body: { tenantId: String(tenant._id) },
      query: { business: String(company._id) },
      user: { id: String(new mongoose.Types.ObjectId()), isSystemAdmin: true },
    });
    expect(result.statusCode).toBe(200);
    expect(result.payload.data.metadata.manualAssignment.assignedByName).toBe("MILIK ADMIN");
    const log = await AuditLog.findOne({ company: company._id, action: "collections.assign" }).lean();
    expect(log.actorName).toBe("MILIK ADMIN");
    expect(log.metadata.channel).toBe("KCB");
  });
});
