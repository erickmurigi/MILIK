// Third pass of the sales-agent privacy work: Owners, Advocates, remittance-style routes and Setup
// aren't "owned" by an agent the way deals/buyers are, so there's no own-records filter to write —
// a sales agent kept to their own records (Sale Settings -> Agent visibility "own") is fully denied
// instead. See middleware/agentScope.js (attachAgentScope, blockScopedAgent).
//
// Each of these route files now mounts attachAgentScope + blockScopedAgent in its router.use chain.
// blockScopedAgent's own pass/fail logic is already covered by the generic unit test in
// controllers/agentScopeInventory.test.js ("the scoped-agent route guard refuses a sales agent and
// passes a manager") — what's new and worth testing here is that each of THESE route files actually
// wires the guard in, with attachAgentScope present and a blockScopedAgent-style guard last in the
// chain. Walking router.stack avoids a full HTTP/supertest round trip (not used elsewhere in this repo).
import { describe, it, expect } from "vitest";
import { attachAgentScope } from "../middleware/agentScope.js";

const ROUTE_FILES = [
  "../routes/settings.js",
  "../routes/owners.js",
  "../routes/advocates.js",
  "../routes/advocateRemittances.js",
  "../routes/rechargeRemittances.js",
  "../routes/ownerPayouts.js",
  "../routes/ownerCommissions.js",
  "../routes/agencyCommissionPayouts.js",
  "../routes/commissionReceipts.js",
];

// Runs one middleware with the (err) => ... callback convention and resolves to the error (or null).
const runGuard = (handle, req) =>
  new Promise((resolve) => Promise.resolve(handle(req, {}, (err) => resolve(err || null))).catch(resolve));

describe("agent scope: full-block routes (Setup, Owners, Advocates, remittances)", () => {
  it.each(ROUTE_FILES)("%s mounts attachAgentScope and follows it with a scoped-agent block", async (path) => {
    const { default: router } = await import(path);
    const globalMiddleware = router.stack.filter((l) => !l.route).map((l) => l.handle);

    expect(globalMiddleware).toContain(attachAgentScope);

    // the scoped-agent block comes straight after attachAgentScope (later steps, e.g. a write check, may follow)
    const guard = globalMiddleware[globalMiddleware.indexOf(attachAgentScope) + 1];
    expect(guard).toBeTypeOf("function");

    const blocked = await runGuard(guard, { saleAgentId: "64b000000000000000000001" });
    expect(blocked?.status).toBe(403);

    const passed = await runGuard(guard, { saleAgentId: null });
    expect(passed).toBeNull();
  });
});
