import { describe, it, expect } from "vitest";
import SmsLog from "../models/SmsLog.js";
import MpesaCollection from "../models/MpesaCollection.js";
import { callController } from "../test/callController.js";
import { routeHandler } from "../test/routeHandler.js";
import { createTestCompany } from "../test/factories.js";
import { trackJob, getJobHealth, JobHeartbeat } from "../utils/jobHealth.js";
import healthRouter from "./platformHealth.js";

const getHealth = routeHandler(healthRouter, "get", "/");
const admin = { id: "milik-admin", email: "admin@milik.test", isSystemAdmin: true };

describe("job heartbeats", () => {
  it("records runs, failures a job catches itself, and late jobs", async () => {
    await trackJob("ok job", { everyMinutes: 60 }, async () => {})();
    await trackJob("caught failure", { everyMinutes: 60 }, async (job) => {
      try { throw new Error("SMTP down"); } catch (err) { job.fail(err); }
    })();
    await trackJob("thrown failure", { everyMinutes: 60 }, async () => { throw new Error("boom"); })();
    await JobHeartbeat.create({ name: "stale job", everyMinutes: 15, lastFinishedAt: new Date(Date.now() - 2 * 60 * 60 * 1000), lastOkAt: new Date(Date.now() - 2 * 60 * 60 * 1000) });

    const byName = Object.fromEntries((await getJobHealth()).map((j) => [j.name, j]));
    expect(byName["ok job"].state).toBe("ok");
    expect(byName["ok job"].runs).toBe(1);
    expect(byName["caught failure"].state).toBe("failing");
    expect(byName["caught failure"].lastError).toBe("SMTP down");
    expect(byName["thrown failure"].failures).toBe(1);
    expect(byName["stale job"].state).toBe("late");

    // a later good run clears "failing"
    await trackJob("caught failure", { everyMinutes: 60 }, async () => {})();
    expect((await getJobHealth()).find((j) => j.name === "caught failure").state).toBe("ok");
  });
});

describe("GET /api/platform-health", () => {
  it("reports server, database, messaging failures and unmatched payments by company", async () => {
    const company = await createTestCompany({ companyName: "Health Test Ltd" });
    await SmsLog.create([
      { business: company._id, channel: "sms", to: "0700000000", body: "x", status: "sent" },
      { business: company._id, channel: "sms", to: "0700000001", body: "y", status: "failed", error: "Insufficient balance" },
    ]);
    await MpesaCollection.collection.insertOne({ business: company._id, amount: 2500, matchingStatus: "unmatched", createdAt: new Date(), transactionCode: "QWE123" });

    const { payload } = await callController(getHealth, { user: admin });
    expect(payload.database.ok).toBe(true);
    expect(payload.server.memoryMb.rss).toBeGreaterThan(0);
    expect(payload.messaging.totals.sms).toMatchObject({ sentWeek: 1, failedWeek: 1 });
    expect(payload.messaging.topFailing[0]).toMatchObject({ company: "Health Test Ltd", failed: 1, lastError: "Insufficient balance" });
    const mpesa = payload.payments.find((p) => p.source === "M-Pesa");
    expect(mpesa.unmatchedWeek).toBe(1);
    expect(mpesa.byCompany[0]).toMatchObject({ company: "Health Test Ltd", amount: 2500 });
  });
});
