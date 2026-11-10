// The auth middleware caches each company for 60s per process. Any write to a
// company must drop that copy immediately — previously locking/archiving a company
// went through paths that never invalidated, so it stayed usable for up to a minute.
import { describe, expect, it, vi } from "vitest";
import Company from "../models/Company.js";
import { createTestCompany } from "../test/factories.js";
import { attachResolvedCompany } from "./verifyToken.js";
import { invalidate, onInvalidate } from "../utils/cacheBus.js";

const resolve = (companyId) =>
  attachResolvedCompany({ headers: { "x-active-company-id": String(companyId) }, user: { isSystemAdmin: true } });

describe("company context cache invalidation", () => {
  it("serves the cached copy until the company changes, then the fresh one", async () => {
    const company = await createTestCompany({ locked: false });
    expect((await resolve(company._id)).locked).toBe(false);

    // A raw query bypassing every controller's manual invalidation call.
    await Company.collection.updateOne({ _id: company._id }, { $set: { locked: true } });
    expect((await resolve(company._id)).locked).toBe(false); // still cached — proves the cache is live

    await Company.updateOne({ _id: company._id }, { $set: { locked: true } });
    expect((await resolve(company._id)).locked).toBe(true);
  });

  it("invalidates on document save (toggleCompanyLock / archive path)", async () => {
    const company = await createTestCompany({ isActive: true });
    expect((await resolve(company._id)).isActive).toBe(true);

    const doc = await Company.findById(company._id);
    doc.isActive = false;
    doc.accountStatus = "Archived";
    await doc.save();
    expect((await resolve(company._id)).isActive).toBe(false);
  });

  it("clears every entry when a write can't be pinned to one company", async () => {
    const a = await createTestCompany({ locked: false });
    const b = await createTestCompany({ locked: false });
    await resolve(a._id);
    await resolve(b._id);

    await Company.collection.updateMany({ _id: { $in: [a._id, b._id] } }, { $set: { locked: true } });
    await Company.updateMany({ _id: { $in: [a._id, b._id] } }, { $set: { locked: true } });
    expect((await resolve(a._id)).locked).toBe(true);
    expect((await resolve(b._id)).locked).toBe(true);
  });

  it("delivers locally without Redis and passes null for a full clear", () => {
    const seen = vi.fn();
    onInvalidate("test-topic", seen);
    invalidate("test-topic", 42);
    invalidate("test-topic");
    expect(seen).toHaveBeenNthCalledWith(1, "42");
    expect(seen).toHaveBeenNthCalledWith(2, null);
  });
});
