// The built-in Milik admin login ("milik-admin") has no user record, so it can't hold a till PIN or be a
// sale's cashier. Its sales, voids, returns and shifts read "Milik Admin" everywhere instead of a blank.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts } from "../../test/factories.js";
import InvLocation from "./models/InvLocation.js";
import InvProduct from "./models/InvProduct.js";
import InvTill from "./models/InvTill.js";
import { createSale, getSale, listSales, voidSale } from "./controllers/posSalesController.js";
import { openSession, closeSession, getActiveSession } from "./controllers/posSessionController.js";
import { createReturn, listReturns } from "./controllers/posReturnsController.js";
import { computeSessionTotals } from "./services/posSessionTotals.js";
import POSSession from "./models/POSSession.js";

describe("Built-in Milik admin at the till", () => {
  it("its sales, voids, returns and shifts are stamped Milik Admin", async () => {
    const company = await createTestCompany({ modules: { inventory: true } });
    await createTestChartOfAccounts(company._id);
    const business = company._id;
    const admin = { _id: "milik-admin", isSystemAdmin: true, superAdminAccess: true, adminAccess: true, company: business };
    const call = (fn, opts = {}) => callController(fn, { user: admin, headers: { "x-active-company-id": String(business) }, ...opts });
    const shop = await InvLocation.create({ business, name: "Shop", code: "ASHOP", type: "retail" });
    const till = await InvTill.create({ business, location: shop._id, name: "ATill" });
    const item = await InvProduct.create({ business, name: "AItem", sku: "ASKU", sellingPrice: 500, costPrice: 0, vatRate: 0, trackStock: false });

    const session = (await call(openSession, { body: { till: String(till._id), openingFloat: 1000 } })).payload.data;
    expect(session.openedBy).toMatchObject({ name: "Milik Admin" });
    expect((await call(getActiveSession, { query: { till: String(till._id) } })).payload.data.openedBy).toMatchObject({ name: "Milik Admin" });

    const sell = async () => (await call(createSale, {
      body: { location: String(shop._id), session: String(session._id), lines: [{ product: String(item._id), qty: 1 }], payments: [{ method: "cash", amount: 500 }] },
    })).payload.data;
    const sale = await sell();
    expect(sale.cashier).toMatchObject({ name: "Milik Admin" });
    expect((await call(getSale, { params: { id: String(sale._id) } })).payload.data.cashier).toMatchObject({ name: "Milik Admin" });
    expect((await call(listSales, { query: {} })).payload.data[0].cashier).toMatchObject({ name: "Milik Admin" });

    const other = await sell();
    const voided = (await call(voidSale, { params: { id: String(other._id) }, body: { voidReason: "Test" } })).payload.data;
    expect(voided.voidedByName).toBe("Milik Admin");

    await call(createReturn, {
      body: { sale: sale._id, lines: [{ saleLine: sale.lines[0]._id, qty: 1, restock: false }], refunds: [{ method: "cash", amount: 500 }], session: session._id, reason: "Test" },
    });
    expect((await call(listReturns, { query: {} })).payload.data[0].createdBy).toMatchObject({ name: "Milik Admin" });

    const t = await computeSessionTotals(await POSSession.findById(session._id).lean());
    expect(t.byCashier[0].label).toBe("Milik Admin");

    const closed = (await call(closeSession, { params: { id: String(session._id) }, body: { closingFloat: 1000 } })).payload.data;
    expect(closed.closedBy).toMatchObject({ name: "Milik Admin" });
  });
});
