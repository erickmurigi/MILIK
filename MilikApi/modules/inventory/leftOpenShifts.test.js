// Shifts left open: a till session still open from an earlier day (Nairobi time) is flagged on the list,
// filterable, counted in the list summary and on the dashboard. Today's open shift is not. In-memory replica set.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser } from "../../test/factories.js";
import InvLocation from "./models/InvLocation.js";
import InvTill from "./models/InvTill.js";
import POSSession from "./models/POSSession.js";
import { listSessions, todayStartEAT } from "./controllers/posSessionController.js";
import { getDashboard } from "./controllers/dashboardController.js";

describe("shifts left open", () => {
  it("flags, filters and counts open shifts from an earlier day only", async () => {
    const company = await createTestCompany({ modules: { inventory: true } });
    const user = await createTestUser({ company });
    const business = company._id;
    const location = await InvLocation.create({ business, name: "Shop" });
    const till = await InvTill.create({ business, location: location._id, name: "Till 1" });
    const start = todayStartEAT();
    const base = { business, location: location._id, till: till._id, openedBy: user._id };
    await POSSession.create({ ...base, sessionNumber: "S-OLD", status: "open", openedAt: new Date(start.getTime() - 26 * 3600e3) });
    await POSSession.create({ ...base, sessionNumber: "S-NOW", status: "open", openedAt: new Date(start.getTime() + 60e3) });
    await POSSession.create({ ...base, sessionNumber: "S-DONE", status: "closed", openedAt: new Date(start.getTime() - 50 * 3600e3), closedAt: new Date() });

    const call = (fn, query = {}) => callController(fn, { user, headers: {}, query });
    const all = await call(listSessions, { summary: "1" });
    const flag = Object.fromEntries(all.payload.data.map((s) => [s.sessionNumber, !!s.leftOpen]));
    expect(flag).toEqual({ "S-OLD": true, "S-NOW": false, "S-DONE": false });
    expect(all.payload.summary).toMatchObject({ open: 2, leftOpen: 1 });

    const only = await call(listSessions, { leftOpen: "1" });
    expect(only.payload.data.map((s) => s.sessionNumber)).toEqual(["S-OLD"]);

    const dash = await call(getDashboard);
    expect(dash.payload.data.counts.leftOpenSessions).toBe(1);
  });
});
