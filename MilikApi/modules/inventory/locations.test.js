// Branch / location codes: blank codes used to clash (a blank counts as a code in the unique index).
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser } from "../../test/factories.js";
import InvLocation from "./models/InvLocation.js";
import { createLocation, updateLocation } from "./controllers/locationsController.js";
import { createTill } from "./controllers/tillsController.js";

const setup = async () => {
  const company = await createTestCompany({ modules: { inventory: true } });
  const user = await createTestUser({ company });
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  return { company, call };
};

describe("locations — codes", () => {
  it("blank codes are made from the name and never clash", async () => {
    const { call } = await setup();
    const a = await call(createLocation, { body: { name: "Main Shop", type: "retail" } });
    const b = await call(createLocation, { body: { name: "Back Store", type: "warehouse" } });
    const c = await call(createLocation, { body: { name: "Main Store", type: "retail" } });
    const d = await call(createLocation, { body: { name: "Westlands", type: "retail" } });
    expect(a.statusCode).toBe(201);
    expect([a, b, c, d].map((r) => r.payload.data.code)).toEqual(["MS", "BS", "MS2", "WESTLA"]);
  });

  it("a typed code already in use is refused with a plain message", async () => {
    const { call } = await setup();
    await call(createLocation, { body: { name: "Main Shop", type: "retail", code: "main" } });
    await expect(call(createLocation, { body: { name: "Other", type: "retail", code: "MAIN" } }))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining("already used by Main Shop") });
  });

  it("editing keeps its own code and fills a blank one", async () => {
    const { company, call } = await setup();
    const loc = await InvLocation.create({ business: company._id, name: "Old Branch", type: "retail" });
    const kept = await call(updateLocation, { params: { id: String(loc._id) }, body: { code: "OB", name: "Old Branch" } });
    expect(kept.payload.data.code).toBe("OB");
    const again = await call(updateLocation, { params: { id: String(loc._id) }, body: { code: "OB" } });
    expect(again.payload.data.code).toBe("OB");
    const blank = await call(updateLocation, { params: { id: String(loc._id) }, body: { code: "" } });
    expect(blank.payload.data.code).toBe("OB"); // made from the name; its own old code doesn't count as taken
  });
});

describe("tills — only where you sell", () => {
  it("a till can go at a shop but not at a warehouse", async () => {
    const { call } = await setup();
    const shop = await call(createLocation, { body: { name: "Main Shop", type: "retail" } });
    const store = await call(createLocation, { body: { name: "Back Store", type: "warehouse" } });
    const ok = await call(createTill, { body: { location: String(shop.payload.data._id), name: "Till 1" } });
    expect(ok.statusCode).toBe(201);
    await expect(call(createTill, { body: { location: String(store.payload.data._id), name: "Till 1" } }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining("warehouse") });
  });
});
