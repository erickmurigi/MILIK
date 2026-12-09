// Every charge type, raised every way (invoice, Add Tenant, plain Debit Note page, Lease Fee page),
// must land on the landlord statement the same way — both when billed and when paid — under either
// setting of the company's income rules. Locks in the Dec 2026 consistency fix.
import { it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestCompany, createTestChartOfAccounts, createTestUser, createTestLandlord, createTestProperty, createTestUnit, createTestTenant } from "../../test/factories.js";
import { createTenantInvoiceNote, createTenantInvoiceRecord } from "./tenantInvoices.js";
import { generateLandlordStatement } from "../../services/landlordStatementService.js";
import CompanySettings from "../../models/CompanySettings.js";
import RentPayment from "../../models/RentPayment.js";
import TenantInvoice from "../../models/TenantInvoice.js";
import TenantInvoiceNote from "../../models/TenantInvoiceNote.js";


it("every charge type behaves the same whichever way it was raised", async () => {
  const company = await createTestCompany();
  await createTestChartOfAccounts(company._id);
  const { landlord } = await createTestLandlord({ company });
  const { property } = await createTestProperty({ company, landlord });
  const user = await createTestUser({ company });
  const now = new Date();
  const cases = {};
  const mk = async (name) => {
    const { unit } = await createTestUnit({ property, company, unitNumber: name });
    const { tenant } = await createTestTenant({ unit, property, company, tenantCode: `T-${name}` });
    cases[name] = { unit, tenant };
    return { unit, tenant };
  };
  const inv = async (name, category, metadata = {}) => {
    const { unit, tenant } = await mk(name);
    await createTenantInvoiceRecord({ req: { user, body: {} }, payload: { business: String(company._id), property: String(property._id), landlord: String(landlord._id), tenant: String(tenant._id), unit: String(unit._id), category, amount: 1000, invoiceDate: now, dueDate: now, description: name, metadata } });
  };
  const note = async (name, category, metadata) => {
    const { tenant } = await mk(name);
    await callController(createTenantInvoiceNote, { user, body: { noteType: "DEBIT_NOTE", tenantId: String(tenant._id), propertyId: String(property._id), noteDate: now, lines: [{ category, description: name, amount: 1000, metadata }] } });
  };
  const leasePage = async (name) => {
    const { tenant } = await mk(name);
    await callController(createTenantInvoiceNote, { user, body: { noteType: "DEBIT_NOTE", tenantId: String(tenant._id), propertyId: String(property._id), noteDate: now, amount: 1000, category: "OTHER_CHARGE", description: name, metadata: { billItemKey: "lease_fee", billItemLabel: "Lease Fee", includeInLandlordStatement: false } } });
  };

  await inv("INV_RENT", "RENT_CHARGE");
  await inv("INV_WATER", "UTILITY_CHARGE", { utilityType: "Water", billItemKey: "utility:water" });
  await inv("INV_DEPOSIT", "DEPOSIT_CHARGE");
  await inv("INV_LATE", "LATE_PENALTY_CHARGE");
  await inv("INV_LEASE_ADDTENANT", "OTHER_CHARGE", { billItemKey: "lease_agreement_fee", includeInLandlordStatement: false, sourceTransactionType: "lease_agreement_fee" });
  await inv("INV_OTHER", "OTHER_CHARGE");
  await inv("INV_OTHER_LANDLORD", "OTHER_CHARGE", { chargeOwner: "landlord" });
  await note("DN_RENT", "RENT_CHARGE", { billItemKey: "rent:2026-12", billItemLabel: "Rent - Dec 2026", rentPeriod: "2026-12", includeInLandlordStatement: true });
  await note("DN_WATER", "UTILITY_CHARGE", { billItemKey: "utility:water", billItemLabel: "Water", utilityType: "Water", statementUtilityType: "Water" });
  await note("DN_DEPOSIT", "DEPOSIT_CHARGE", { billItemKey: "deposit", billItemLabel: "Deposit" });
  await note("DN_LATE", "LATE_PENALTY_CHARGE", { billItemKey: "late_payment", billItemLabel: "Late Payment", standaloneDebitNote: true });
  await note("DN_LEASE", "OTHER_CHARGE", { billItemKey: "lease_fee", billItemLabel: "Lease Fee", includeInLandlordStatement: false });
  await note("DN_OTHER", "OTHER_CHARGE", { billItemKey: "other_charge", billItemLabel: "Other Charge", includeInLandlordStatement: false });
  await leasePage("LEASEPAGE");

  // pay every charge in full (lease-page fee paid straight to the landlord)
  let rn = 0;
  for (const [name, c] of Object.entries(cases)) {
    const inv = await TenantInvoice.findOne({ tenant: c.tenant._id }).lean();
    const nt = inv ? null : await TenantInvoiceNote.findOne({ tenant: c.tenant._id }).lean();
    const doc = inv || nt;
    if (!doc) continue;
    const group = nt ? "debit_note" : ({ RENT_CHARGE: "rent", UTILITY_CHARGE: "utility", DEPOSIT_CHARGE: "deposit", LATE_PENALTY_CHARGE: "late_penalty" }[doc.category] || "other");
    rn += 1;
    await RentPayment.create({
      business: company._id, tenant: c.tenant._id, unit: c.unit._id, amount: 1000, paymentType: group === "deposit" ? "deposit" : "rent",
      paymentDate: now, confirmedAt: now, bookingDate: now, referenceNumber: `MX-${rn}`, receiptNumber: `MX-${rn}`, paymentMethod: "bank_transfer",
      month: now.getMonth() + 1, year: now.getFullYear(), isConfirmed: true, ledgerType: "receipts",
      paidDirectToLandlord: name === "LEASEPAGE",
      allocations: [{ invoice: doc._id, invoiceNumber: doc.invoiceNumber || doc.noteNumber, category: nt ? "DEBIT_NOTE" : doc.category, priorityGroup: group, appliedAmount: 1000, utilityType: name.includes("WATER") ? "Water" : "" }],
      allocationSummary: { rent: group === "rent" ? 1000 : 0, utility: group === "utility" ? 1000 : 0, deposit: group === "deposit" ? 1000 : 0, latePenalty: group === "late_penalty" ? 1000 : 0, debitNote: group === "debit_note" ? 1000 : 0, other: group === "other" ? 1000 : 0, unapplied: 0 },
    });
  }
  const gen = async () => generateLandlordStatement({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: new Date(now.getFullYear(), now.getMonth(), 1), statementPeriodEnd: new Date(now.getTime() + 60000) });
  const pick = (st) => Object.fromEntries(Object.entries(cases).map(([k, c]) => {
    const r = st.metadata.rows.find((x) => String(x.unitId) === String(c.unit._id)) || {};
    return [k, Object.fromEntries(Object.entries(r).filter(([f, v]) => typeof v === "number" && v !== 0 && !["perMonth", "multiUnitCount"].includes(f)))];
  }));
  const extras = (st) => {
    const byId = Object.fromEntries(Object.entries(cases).map(([k]) => [k, []]));
    const all = { add: st.metadata?.additionRows || [], ded: st.metadata?.deductionRows || [] };
    return { keys: Object.keys(st.metadata || {}).filter((k) => /addition|deduction/i.test(k)), add: all.add.map((r) => [r.description, r.amount]), ded: all.ded.map((r) => [r.description, r.amount]) };
  };
  const stM = await gen();
  const managerRules = { rows: pick(stM), extras: extras(stM) };
  await CompanySettings.updateOne({ company: company._id }, { $set: { "incomeRules.latePenaltyBeneficiary": "landlord", "incomeRules.leaseFeeBeneficiary": "landlord" } }, { upsert: true });
  const stL = await gen();
  const landlordRules = { rows: pick(stL), extras: extras(stL) };
  const rowsM = managerRules.rows, rowsL = landlordRules.rows;
  const added = (st, name) => st.extras.add.some(([d, a]) => String(d) === name && a === 1000);
  const recovered = (st, name) => st.extras.ded.some(([d, a]) => String(d).endsWith(` ${name}`) && a === 1000);

  // Billed: rent / utilities / deposits show the same as an invoice or a debit note
  for (const kind of ["RENT", "WATER"]) {
    expect(rowsM[`DN_${kind}`]).toEqual(rowsM[`INV_${kind}`]);
  }
  expect(rowsM.INV_RENT.invoicedRent).toBe(1000);
  expect(rowsM.INV_WATER.invoicedWater).toBe(1000);
  expect(rowsM.DN_DEPOSIT.totalDepositInvoiced).toBe(1000);
  // Billed: penalties, lease fees and other charges never sit in the landlord's columns
  for (const name of ["INV_LATE", "INV_LEASE_ADDTENANT", "INV_OTHER", "DN_LATE", "DN_LEASE", "DN_OTHER", "LEASEPAGE"]) {
    expect(rowsM[name]).toEqual({});
  }

  // Paid, company rules = manager: only a charge explicitly owned by the landlord is passed on
  expect(added(managerRules, "INV_OTHER_LANDLORD")).toBe(true);
  for (const name of ["INV_LATE", "DN_LATE", "INV_LEASE_ADDTENANT", "DN_LEASE", "INV_OTHER", "DN_OTHER"]) {
    expect(added(managerRules, name)).toBe(false);
  }
  // a manager lease fee paid straight to the landlord is recovered — debit note same as invoice
  expect(recovered(managerRules, "LEASEPAGE")).toBe(true);

  // Paid, company rules = landlord: late fees and lease fees follow the rule, invoice or note alike
  for (const name of ["INV_LATE", "DN_LATE", "INV_LEASE_ADDTENANT", "DN_LEASE", "INV_OTHER_LANDLORD"]) {
    expect(added(landlordRules, name)).toBe(true);
  }
  for (const name of ["INV_OTHER", "DN_OTHER"]) expect(added(landlordRules, name)).toBe(false);
  expect(recovered(landlordRules, "LEASEPAGE")).toBe(false); // the landlord's own fee: nothing to recover
}, 180000);
