// Turnover rent (percentage of reported sales above a breakpoint) and repair recharges (a maintenance
// job billed back to the tenant).
import { describe, it, expect } from "vitest";
import { callController } from "../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser, createTestLease } from "../test/factories.js";
import { createTenantInvoiceRecord } from "../controllers/propertyController/tenantInvoices.js";
import { updateLeaseTurnoverSettings, addLeaseTurnoverReport } from "../controllers/propertyController/lease.js";
import { rechargeMaintenanceToTenant, deleteMaintenance } from "../controllers/propertyController/maintenance.js";
import { computeTurnoverRent, resolveBreakpoint } from "./turnoverRentService.js";
import { resolveChargeOwner } from "./incomeOwnershipService.js";
import TenantInvoice from "../models/TenantInvoice.js";
import Maintenance from "../models/Maintenance.js";
import FinancialLedgerEntry from "../models/FinancialLedgerEntry.js";
import Unit from "../models/Unit.js";

const base = async () => {
  const company = await createTestCompany();
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const { lease, tenant, unit } = await createTestLease({ company, rentAmount: 50000 });
  return { company, user, lease, tenant, unit };
};

describe("turnover rent", () => {
  it("works out the breakpoint and the share above it", () => {
    expect(resolveBreakpoint({ settings: { percentage: 5, breakpointType: "natural" }, monthlyRent: 50000 })).toBe(1000000);
    expect(resolveBreakpoint({ settings: { percentage: 5, breakpointType: "fixed", breakpointAmount: 800000 }, monthlyRent: 50000 })).toBe(800000);
    expect(computeTurnoverRent({ grossSales: 1300000, breakpoint: 1000000, percentage: 5 })).toBe(15000);
    expect(computeTurnoverRent({ grossSales: 900000, breakpoint: 1000000, percentage: 5 })).toBe(0);
  });

  it("bills a month's turnover rent once, as rent that never blocks the month's normal rent", async () => {
    const { company, user, lease, tenant, unit } = await base();
    const params = { id: String(lease._id) };
    await expect(callController(addLeaseTurnoverReport, { user, params, body: { periodStart: new Date(), grossSales: 2000000 } })).rejects.toThrow(/not set up/);
    await callController(updateLeaseTurnoverSettings, { user, params, body: { enabled: true, percentage: 5, breakpointType: "natural" } });

    const month = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const { payload } = await callController(addLeaseTurnoverReport, { user, params, body: { periodStart: month, grossSales: 1300000 } });
    expect(payload.report).toMatchObject({ grossSales: 1300000, breakpoint: 1000000, turnoverRent: 15000 });
    const inv = await TenantInvoice.findOne({ tenant: tenant._id, "metadata.billItemKey": "turnover_rent" }).lean();
    expect(inv).toMatchObject({ category: "RENT_CHARGE", amount: 15000, invoiceNumber: payload.invoiceNumber });

    await expect(callController(addLeaseTurnoverReport, { user, params, body: { periodStart: month, grossSales: 1 } })).rejects.toThrow(/already billed/);

    // the month's normal rent still books
    const unitDoc = await Unit.findById(unit._id).lean();
    const rent = await createTenantInvoiceRecord({ req: { user, body: {} }, payload: {
      business: String(company._id), tenant: String(tenant._id), unit: String(unit._id), property: String(unitDoc.property),
      category: "RENT_CHARGE", amount: 50000, invoiceDate: month, dueDate: new Date(month.getFullYear(), month.getMonth(), 5), description: "Rent",
    } });
    expect((rent.invoice || rent).amount).toBe(50000);

    // below the breakpoint: recorded, nothing billed
    const prev = new Date(month.getFullYear(), month.getMonth() - 1, 1);
    const below = await callController(addLeaseTurnoverReport, { user, params, body: { periodStart: prev, grossSales: 400000 } });
    expect(below.payload.report.turnoverRent).toBe(0);
    expect(below.payload.invoiceNumber).toBe("");
  }, 60000);
});

describe("repair recharge", () => {
  it("bills a job back to the tenant once, owned by whoever paid for the repair", async () => {
    const { company, user, tenant, unit } = await base();
    const job = await Maintenance.create({ business: company._id, unit: unit._id, tenant: tenant._id, title: "Broken window", description: "Tenant broke it", actualCost: 6500, status: "completed" });
    const params = { id: String(job._id) };

    await expect(callController(rechargeMaintenanceToTenant, { user, params, body: {} })).rejects.toThrow(/landlord or manager/);
    const { payload } = await callController(rechargeMaintenanceToTenant, { user, params, body: { owner: "landlord" } });
    const inv = await TenantInvoice.findById(payload.invoiceId).lean();
    expect(inv).toMatchObject({ category: "OTHER_CHARGE", amount: 6500 });
    expect(inv.metadata).toMatchObject({ billItemKey: "repair_recharge", chargeOwner: "landlord", maintenanceId: String(job._id) });
    expect(resolveChargeOwner({ invoice: inv })).toBe("landlord");
    const legs = await FinancialLedgerEntry.find({ sourceTransactionId: String(inv._id) }).lean();
    expect(legs.every((e) => e.ownerKey === "landlord")).toBe(true);
    expect(payload.maintenance.recharge).toMatchObject({ invoiceNumber: inv.invoiceNumber, amount: 6500, owner: "landlord" });

    await expect(callController(rechargeMaintenanceToTenant, { user, params, body: { owner: "manager" } })).rejects.toThrow(/already recharged/);
    await expect(callController(deleteMaintenance, { user, params })).rejects.toThrow(/Cancel the recharge invoice/);

    // once the recharge invoice is cancelled the job can be recharged again
    await TenantInvoice.updateOne({ _id: inv._id }, { $set: { status: "cancelled" } });
    const again = await callController(rechargeMaintenanceToTenant, { user, params, body: { owner: "manager", amount: 5000 } });
    const inv2 = await TenantInvoice.findById(again.payload.invoiceId).lean();
    expect(inv2.metadata.chargeOwner).toBe("manager");
    expect(inv2.amount).toBe(5000);
  }, 60000);
});
