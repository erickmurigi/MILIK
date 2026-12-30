// Margin alerts: below cost / under the company's target, judged on the price before VAT when shelf prices
// include it. Products list filter + flags + toolbar counts, and the dashboard counts. In-memory replica set.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestUser } from "../../test/factories.js";
import InvProduct from "./models/InvProduct.js";
import "./models/InvCategory.js"; // the list populates the category
import InvPOSSettings from "./models/InvPOSSettings.js";
import { listProducts } from "./controllers/productsController.js";
import { getDashboard } from "./controllers/dashboardController.js";
import { marginFlag, marginOf } from "./services/margins.js";

let seq = 0;
const setup = async ({ pricesIncludeVat = true, minMarginPercent } = {}) => {
  const company = await createTestCompany({ modules: { inventory: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  await InvPOSSettings.create({ business, pricesIncludeVat, ...(minMarginPercent !== undefined ? { minMarginPercent } : {}) });
  const call = (fn, opts = {}) => callController(fn, { user, headers: {}, ...opts });
  const make = (name, sellingPrice, costPrice, vatRate = 16, extra = {}) =>
    InvProduct.create({ business, name: `${name} ${++seq}`, sku: `MG-${seq}`, sellingPrice, costPrice, vatRate, ...extra });
  const names = (res) => res.payload.data.map((p) => p.name.replace(/ \d+$/, "")).sort();
  return { call, make, names };
};

describe("margin alerts", () => {
  it("one rule: price before VAT vs cost; no cost or no price is never flagged", () => {
    // 116 incl. 16% VAT keeps 100: cost 105 is below cost, 95 is a 5% margin, 80 is 20%
    expect(marginOf({ sellingPrice: 116, costPrice: 95, vatRate: 16 }, true)).toBe(5);
    expect(marginFlag({ sellingPrice: 116, costPrice: 105, vatRate: 16 })).toBe("below_cost");
    expect(marginFlag({ sellingPrice: 116, costPrice: 95, vatRate: 16 })).toBe("low");
    expect(marginFlag({ sellingPrice: 116, costPrice: 80, vatRate: 16 })).toBe(null);
    // VAT added on top at the till: the price itself is what's kept, so 116 vs 105 is a 9.5% margin, not a loss
    expect(marginFlag({ sellingPrice: 116, costPrice: 105, vatRate: 16 }, { pricesIncludeVat: false })).toBe("low");
    expect(marginFlag({ sellingPrice: 116, costPrice: 105, vatRate: 16 }, { pricesIncludeVat: false, minMarginPercent: 5 })).toBe(null);
    expect(marginFlag({ sellingPrice: 0, costPrice: 50 })).toBe(null);
    expect(marginFlag({ sellingPrice: 50, costPrice: 0 })).toBe(null);
    // target 0 = only below cost is flagged
    expect(marginFlag({ sellingPrice: 116, costPrice: 95, vatRate: 16 }, { minMarginPercent: 0 })).toBe(null);
  });

  it("the products list filters, flags and counts the same way the dashboard does", async () => {
    const t = await setup();
    await t.make("Loss", 116, 105);
    await t.make("Thin", 116, 95);
    await t.make("Fine", 116, 80);
    await t.make("NoCost", 116, 0);
    await t.make("OldLoss", 116, 105, 16, { active: false }); // inactive: listed when filtered, not counted

    expect(t.names(await t.call(listProducts, { query: { margin: "below_cost" } }))).toEqual(["Loss", "OldLoss"]);
    expect(t.names(await t.call(listProducts, { query: { margin: "low" } }))).toEqual(["Thin"]);
    expect(t.names(await t.call(listProducts, { query: { margin: "alert", active: "true" } }))).toEqual(["Loss", "Thin"]);

    const all = await t.call(listProducts, { query: { summary: "1", limit: "100" } });
    const flags = Object.fromEntries(all.payload.data.map((p) => [p.name.replace(/ \d+$/, ""), p.marginFlag]));
    expect(flags).toMatchObject({ Loss: "below_cost", Thin: "low", Fine: null, NoCost: null });
    expect(all.payload.summary.marginAlerts).toEqual({ belowCost: 1, low: 1, target: 10 });

    const dash = await t.call(getDashboard, { query: {} });
    expect(dash.payload.data.margins).toEqual({ belowCost: 1, low: 1, target: 10 });
  });

  it("follows the company's settings: VAT on top, and its own target", async () => {
    const t = await setup({ pricesIncludeVat: false, minMarginPercent: 30 });
    await t.make("Was loss", 116, 105); // VAT on top: keeps 116, a 9.5% margin, under the 30% target
    await t.make("Good", 200, 100);     // 50%
    const res = await t.call(listProducts, { query: { summary: "1" } });
    expect(res.payload.summary.marginAlerts).toEqual({ belowCost: 0, low: 1, target: 30 });
    expect(t.names(await t.call(listProducts, { query: { margin: "low" } }))).toEqual(["Was loss"]);
  });
});
