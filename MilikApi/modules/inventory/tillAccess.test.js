// orTill: a list the till screen needs (locations, tills, payment methods, POS settings,
// categories) opens for someone with the page's own right OR the POS Terminal right —
// so a cashier without stock-admin rights still gets their shop and till.
import { describe, it, expect, vi } from "vitest";

const posAllowed = { value: false };
vi.mock("../../controllers/verifyToken.js", () => ({
  requireCompanyPermission: () => (req, res, next) =>
    (posAllowed.value ? next() : next(Object.assign(new Error("Permission denied for pos-terminal.view"), { status: 403 }))),
}));

const { orTill } = await import("./routes/tillAccess.js");

const pageRight = (ok) => (req, res, next) => (ok ? next() : next(Object.assign(new Error("Permission denied"), { status: 403 })));
const run = (mw) => new Promise((resolve) => mw({}, {}, (err) => resolve(err || null)));

describe("orTill", () => {
  it("lets in someone with the page's own right", async () => {
    posAllowed.value = false;
    expect(await run(orTill(pageRight(true)))).toBeNull();
  });

  it("lets in a cashier who only has the POS Terminal right", async () => {
    posAllowed.value = true;
    expect(await run(orTill(pageRight(false)))).toBeNull();
  });

  it("refuses someone with neither right", async () => {
    posAllowed.value = false;
    const err = await run(orTill(pageRight(false)));
    expect(err?.status).toBe(403);
  });
});
