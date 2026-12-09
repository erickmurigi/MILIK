// Company charge types (Settings → Charge Types): service charge, parking, insurance... Billed as
// OTHER_CHARGE tagged "charge:<code>", with owner / statement / penalty / tax behaviour taken from the
// charge type on the server, whichever path raised the charge.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import {
  createTestCompany, createTestChartOfAccounts, createTestCompanySettings, createTestUser,
  createTestLandlord, createTestProperty, createTestUnit, createTestTenant, createTestLease,
} from "../../test/factories.js";
import { addChargeType, updateChargeType, deleteChargeType } from "./companySettings.js";
import { createTenantInvoiceNote, createTenantInvoiceRecord } from "./tenantInvoices.js";
import { processAutoRentInvoices } from "../../services/autoRentInvoicingService.js";
import { generateLandlordStatement } from "../../services/landlordStatementService.js";
import { sanitizeRecurringCharges, getChargeTypes, clearChargeTypeCache } from "../../services/chargeTypeService.js";
import Tenant from "../../models/Tenant.js";
import TenantInvoice from "../../models/TenantInvoice.js";
import TenantInvoiceNote from "../../models/TenantInvoiceNote.js";
import FinancialLedgerEntry from "../../models/FinancialLedgerEntry.js";
import RentPayment from "../../models/RentPayment.js";
import { createTestTenantInvoice, createTestLatePenaltyRule } from "../../test/factories.payments.js";
import { previewLatePenalties } from "./latePenalties.js";

const addType = async (user, company, body) =>
  callController(addChargeType, { user, params: { businessId: String(company._id) }, body });

const setup = async () => {
  clearChargeTypeCache();
  const company = await createTestCompany();
  await createTestChartOfAccounts(company._id);
  await createTestCompanySettings({ company, autoInvoicing: { enabled: true, billingDay: 1 } });
  const user = await createTestUser({ company });
  const parking = (await addType(user, company, { name: "Parking", owner: "landlord", lateFeeApplies: true, defaultAmount: 2000 })).payload.chargeType;
  const admin = (await addType(user, company, { name: "Admin Fee", owner: "manager", billing: "one_off" })).payload.chargeType;
  return { company, user, parking, admin };
};

describe("charge types", () => {
  it("are set up in settings with a fixed code, unique names, and archive instead of delete", async () => {
    const { company, user, parking, admin } = await setup();
    expect(parking).toMatchObject({ code: "parking", owner: "landlord", billing: "recurring", lateFeeApplies: true, defaultAmount: 2000, isActive: true });
    expect(admin).toMatchObject({ code: "admin_fee", owner: "manager", billing: "one_off", lateFeeApplies: false });
    await expect(addType(user, company, { name: "parking" })).rejects.toThrow();
    await expect(addType(user, company, { name: "X", owner: "someone" })).rejects.toThrow();

    // a rename keeps the code invoices point at
    const renamed = await callController(updateChargeType, { user, params: { businessId: String(company._id), chargeTypeId: String(parking._id) }, body: { name: "Car Park" } });
    expect(renamed.payload.chargeType).toMatchObject({ name: "Car Park", code: "parking" });

    await callController(deleteChargeType, { user, params: { businessId: String(company._id), chargeTypeId: String(admin._id) } });
    const types = await getChargeTypes(company._id);
    expect(types.find((t) => t.code === "admin_fee").isActive).toBe(false);

    // tenant rows: unknown types, zero amounts and repeats are dropped
    expect(sanitizeRecurringCharges([
      { chargeType: "parking", amount: 1500 }, { chargeType: "parking", amount: 9 }, { chargeType: "nope", amount: 5 }, { chargeType: "admin_fee", amount: 0 },
    ], types)).toEqual([{ chargeType: "parking", label: "Car Park", amount: 1500 }]);
  }, 60000);

  it("auto billing bills a tenant's recurring charges once per period, tagged from the charge type", async () => {
    const { company, admin } = await setup();
    const { tenant } = await createTestLease({ company, rentAmount: 20000, autoInvoice: true, status: "active" });
    await Tenant.updateOne({ _id: tenant._id }, { $set: { recurringCharges: [{ chargeType: "parking", label: "Parking", amount: 2000 }, { chargeType: "admin_fee", label: "Admin Fee", amount: 500 }] } });
    await callController(deleteChargeType, { user: await createTestUser({ company }), params: { businessId: String(company._id), chargeTypeId: String(admin._id) } });
    clearChargeTypeCache();

    const first = await processAutoRentInvoices(company._id, new Date(), { forceRun: true });
    expect(first[0].errors).toEqual([]);
    await processAutoRentInvoices(company._id, new Date(), { forceRun: true });

    const charges = await TenantInvoice.find({ tenant: tenant._id, category: "OTHER_CHARGE" }).lean();
    expect(charges).toHaveLength(1); // archived admin fee not billed; parking not billed twice
    expect(charges[0].amount).toBe(2000);
    expect(charges[0].metadata).toMatchObject({
      billItemKey: "charge:parking", billItemLabel: "Parking", chargeOwner: "landlord", lateFeeApplies: true,
      includeInLandlordStatement: false, sourceTransactionType: "recurring_tenant_charge",
    });
    const rent = await TenantInvoice.find({ tenant: tenant._id, category: "RENT_CHARGE" }).lean();
    expect(rent).toHaveLength(1);
    // same billing period and due date as the rent it was billed with
    expect(charges[0].dueDate.getTime()).toBe(rent[0].dueDate.getTime());
    expect(charges[0].metadata.periodKey).toBe(rent[0].metadata.periodKey);
  }, 60000);

  it("settings decide the behaviour, not the request, and a booked period is billed once", async () => {
    const { company, user } = await setup();
    const { landlord } = await createTestLandlord({ company });
    const { property } = await createTestProperty({ company, landlord });
    const { unit } = await createTestUnit({ property, company });
    const { tenant } = await createTestTenant({ unit, property, company });
    const now = new Date();
    const payload = (metadata) => ({
      business: String(company._id), property: String(property._id), landlord: String(landlord._id), tenant: String(tenant._id), unit: String(unit._id),
      category: "OTHER_CHARGE", amount: 700, invoiceDate: now, dueDate: now, description: "Admin", metadata,
    });

    const created = await createTenantInvoiceRecord({ req: { user, body: {} }, payload: payload({ billItemKey: "charge:admin_fee", chargeOwner: "landlord", includeInLandlordStatement: true, periodKey: "monthly:2026-12-01" }) });
    const first = created.invoice || created;
    expect(first.metadata).toMatchObject({ chargeOwner: "manager", includeInLandlordStatement: false, lateFeeApplies: false });
    const again = await createTenantInvoiceRecord({ req: { user, body: {} }, payload: payload({ billItemKey: "charge:admin_fee", periodKey: "monthly:2026-12-01" }) });
    expect(String(again._id || again.invoice?._id)).toBe(String(first._id));
    expect(await TenantInvoice.countDocuments({ tenant: tenant._id, category: "OTHER_CHARGE" })).toBe(1);

    await expect(createTenantInvoiceRecord({ req: { user, body: {} }, payload: payload({ billItemKey: "charge:unknown" }) })).rejects.toThrow(/charge type/i);
    await expect(createTenantInvoiceRecord({ req: { user, body: {} }, payload: { ...payload({ billItemKey: "charge:parking" }), category: "RENT_CHARGE" } })).rejects.toThrow(/other charges/i);
  }, 60000);

  it("debit notes, the ledger and the landlord statement follow the charge's owner", async () => {
    const { company, user } = await setup();
    const { landlord } = await createTestLandlord({ company });
    const { property } = await createTestProperty({ company, landlord });
    const now = new Date();
    const cases = {};
    for (const name of ["PARK_INV", "ADMIN_INV", "PARK_DN"]) {
      const { unit } = await createTestUnit({ property, company, unitNumber: name });
      const { tenant } = await createTestTenant({ unit, property, company, tenantCode: `T-${name}` });
      cases[name] = { unit, tenant };
    }
    const inv = async (name, key) => createTenantInvoiceRecord({ req: { user, body: {} }, payload: {
      business: String(company._id), property: String(property._id), landlord: String(landlord._id), tenant: String(cases[name].tenant._id), unit: String(cases[name].unit._id),
      category: "OTHER_CHARGE", amount: 1000, invoiceDate: now, dueDate: now, description: name, metadata: { billItemKey: key },
    } });
    await inv("PARK_INV", "charge:parking");
    await inv("ADMIN_INV", "charge:admin_fee");
    await callController(createTenantInvoiceNote, { user, body: {
      noteType: "DEBIT_NOTE", tenantId: String(cases.PARK_DN.tenant._id), propertyId: String(property._id), noteDate: now,
      lines: [{ category: "OTHER_CHARGE", description: "PARK_DN", amount: 1000, metadata: { billItemKey: "charge:parking", billItemLabel: "Parking" } }],
    } });

    const dn = await TenantInvoiceNote.findOne({ tenant: cases.PARK_DN.tenant._id }).lean();
    expect(dn.metadata).toMatchObject({ billItemKey: "charge:parking", chargeOwner: "landlord", includeInLandlordStatement: false });
    const dnLegs = await FinancialLedgerEntry.find({ sourceTransactionId: String(dn._id) }).lean();
    expect(dnLegs.length).toBeGreaterThan(0);
    expect(dnLegs.every((e) => e.ownerKey === "landlord")).toBe(true);
    const parkInv = await TenantInvoice.findOne({ tenant: cases.PARK_INV.tenant._id }).lean();
    const invLegs = await FinancialLedgerEntry.find({ sourceTransactionId: String(parkInv._id) }).lean();
    expect(invLegs.every((e) => e.ownerKey === "landlord")).toBe(true);

    let rn = 0;
    for (const [name, c] of Object.entries(cases)) {
      const doc = (await TenantInvoice.findOne({ tenant: c.tenant._id }).lean()) || (await TenantInvoiceNote.findOne({ tenant: c.tenant._id }).lean());
      const group = doc.noteNumber ? "debit_note" : "other";
      rn += 1;
      await RentPayment.create({
        business: company._id, tenant: c.tenant._id, unit: c.unit._id, amount: 1000, paymentType: "rent",
        paymentDate: now, confirmedAt: now, bookingDate: now, referenceNumber: `CT-${rn}`, receiptNumber: `CT-${rn}`, paymentMethod: "bank_transfer",
        month: now.getMonth() + 1, year: now.getFullYear(), isConfirmed: true, ledgerType: "receipts",
        allocations: [{ invoice: doc._id, invoiceNumber: doc.invoiceNumber || doc.noteNumber, category: doc.noteNumber ? "DEBIT_NOTE" : doc.category, priorityGroup: group, appliedAmount: 1000 }],
        allocationSummary: { rent: 0, utility: 0, deposit: 0, latePenalty: 0, debitNote: group === "debit_note" ? 1000 : 0, other: group === "other" ? 1000 : 0, unapplied: 0 },
      });
    }
    const st = await generateLandlordStatement({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: new Date(now.getFullYear(), now.getMonth(), 1), statementPeriodEnd: new Date(now.getTime() + 60000) });
    const added = (st.metadata?.additionRows || []).map((r) => [r.description, r.amount]);
    expect(added).toContainEqual(["PARK_INV", 1000]);
    expect(added).toContainEqual(["PARK_DN", 1000]);
    expect(added.some(([d]) => d === "ADMIN_INV")).toBe(false);
    // never in the billed rent/utility columns
    for (const c of Object.values(cases)) {
      const row = st.metadata.rows.find((x) => String(x.unitId) === String(c.unit._id)) || {};
      expect(Number(row.invoicedRent || 0)).toBe(0);
    }
  }, 120000);

  it("late penalty rules charge on a charge type only when it says late fees apply", async () => {
    const { tenant, unit, property, company, landlord } = await createTestLease({});
    const user = await createTestUser({ company });
    const rule = await createTestLatePenaltyRule({ company, calculationType: "percentage_overdue_balance", rateOrAmount: 10, graceDays: 0, minimumOverdueDays: 0 });
    const dueDate = new Date(2026, 2, 1);
    const base = { company, property, landlord, tenant, unit, invoiceDate: dueDate, dueDate, status: "pending" };
    await createTestTenantInvoice({ ...base, category: "RENT_CHARGE", amount: 10000 });
    await createTestTenantInvoice({ ...base, category: "OTHER_CHARGE", amount: 2000, metadata: { billItemKey: "charge:parking", lateFeeApplies: true } });
    await createTestTenantInvoice({ ...base, category: "OTHER_CHARGE", amount: 3000, metadata: { billItemKey: "charge:admin_fee", lateFeeApplies: false } });
    await createTestTenantInvoice({ ...base, category: "OTHER_CHARGE", amount: 4000, metadata: { billItemKey: "lease_fee" } });

    const { payload } = await callController(previewLatePenalties, { user, body: { ruleId: String(rule._id), runDate: new Date(2026, 2, 20) } });
    expect(payload.summary.eligibleCount).toBe(2);
    expect(payload.summary.totalPenaltyAmount).toBe(1200); // 10% of rent 10,000 + parking 2,000
  }, 60000);
});
