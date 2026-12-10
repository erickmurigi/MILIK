// Landlord statement speed check on a large seeded property (in-memory database only). Opt-in, slow:
//   PERF=1 npx vitest run services/landlordStatement.perf.test.js
// One property, UNITS tenants, MONTHS of monthly rent bills + receipts, last month processed
// (so the live Bal B/F path runs). Times generateLandlordStatement and counts its queries.
import { it } from "vitest";
import fs from "node:fs";
import mongoose from "mongoose";
import { generateLandlordStatement } from "./landlordStatementService.js";
import { statementCloseChecks } from "./statementCloseChecks.js";
import { createTestProperty, createTestChartOfAccounts, createTestUser } from "../test/factories.js";
import { createTestProcessedStatement } from "../test/factories.landlord.js";
import ChartOfAccount from "../models/ChartOfAccount.js";
import Unit from "../models/Unit.js";
import Tenant from "../models/Tenant.js";
import TenantInvoice from "../models/TenantInvoice.js";
import RentPayment from "../models/RentPayment.js";
import LandlordStatement from "../models/LandlordStatement.js";
import LandlordStatementTenantBalance from "../models/LandlordStatementTenantBalance.js";

const UNITS = Number(process.env.PERF_UNITS || 300);
const MONTHS = Number(process.env.PERF_MONTHS || 36);

it.skipIf(!process.env.PERF)("landlord statement at scale", async () => {
  const { property, company, landlord } = await createTestProperty({});
  await createTestChartOfAccounts(company._id);
  const user = await createTestUser({ company });
  const business = company._id;
  const rentAcct = await ChartOfAccount.findOne({ business, code: "4100" }).lean();
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const monthStart = (k) => new Date(y, m - k, 1, 0, 1);

  const units = await Unit.insertMany(Array.from({ length: UNITS }, (_, i) => ({
    business, property: property._id, unitNumber: `U-${i}`, unitType: "1bed", rent: 10_000, deposit: 10_000, status: "occupied",
  })));
  const tenants = await Tenant.insertMany(units.map((u, i) => ({
    business, unit: u._id, name: `Tenant ${i}`, tenantCode: `T-${i}`, rent: 10_000, moveInDate: monthStart(MONTHS), status: "active",
  })));

  const invoices = [];
  const receipts = [];
  tenants.forEach((t, i) => {
    for (let k = MONTHS; k >= 0; k -= 1) {
      const d = monthStart(k);
      const unpaid = i % 7 === 0 && k < 3; // some arrears
      invoices.push({
        business, property: property._id, landlord: landlord._id, tenant: t._id, unit: t.unit,
        invoiceNumber: `INV-${i}-${k}`, category: "RENT_CHARGE", amount: 10_000, outstanding: unpaid ? 10_000 : 0,
        status: unpaid ? "pending" : "paid", invoiceDate: d, dueDate: new Date(d.getTime() + 5 * 86_400_000),
        createdBy: user._id, chartAccount: rentAcct._id, createdAt: d, updatedAt: d,
      });
    }
  });
  for (let i = 0; i < invoices.length; i += 5000) await TenantInvoice.insertMany(invoices.slice(i, i + 5000), { ordered: false });
  const invByNo = new Map((await TenantInvoice.find({ business }).select("_id invoiceNumber invoiceDate").lean()).map((d) => [d.invoiceNumber, d]));
  tenants.forEach((t, i) => {
    for (let k = MONTHS; k >= 0; k -= 1) {
      if (i % 7 === 0 && k < 3) continue;
      const inv = invByNo.get(`INV-${i}-${k}`);
      const paid = new Date(inv.invoiceDate.getTime() + 3 * 86_400_000);
      receipts.push({
        business, tenant: t._id, unit: t.unit, amount: 10_000, paymentType: "rent", paymentDate: paid, recordDate: paid,
        referenceNumber: `R-${i}-${k}`, receiptNumber: `RCT-${i}-${k}`, paymentMethod: "bank_transfer",
        month: paid.getMonth() + 1, year: paid.getFullYear(), isConfirmed: true, confirmedAt: paid, createdAt: paid, updatedAt: paid,
        postingStatus: "posted", ledgerType: "receipts",
        allocations: [{ invoice: inv._id, invoiceNumber: inv.invoiceNumber, category: "RENT_CHARGE", priorityGroup: "rent", appliedAmount: 10_000 }],
        allocationSummary: { rent: 10_000, deposit: 0, utility: 0, latePenalty: 0, debitNote: 0, other: 0, unapplied: 0 },
      });
    }
  });
  for (let i = 0; i < receipts.length; i += 5000) await RentPayment.insertMany(receipts.slice(i, i + 5000), { ordered: false });
  // real history keeps its old dates (insertMany stamps today's)
  await RentPayment.collection.updateMany({ business }, [{ $set: { updatedAt: "$createdAt" } }]);
  await TenantInvoice.collection.updateMany({ business }, [{ $set: { updatedAt: "$createdAt", createdAt: "$invoiceDate" } }]);

  // last month processed, with its frozen tenant balances
  const prevStart = new Date(y, m - 1, 1), prevEnd = new Date(y, m, 0, 23, 59, 59, 999), curStart = new Date(y, m, 1);
  const args = (start, end) => ({ propertyId: String(property._id), landlordId: String(landlord._id), statementPeriodStart: start, statementPeriodEnd: end });

  let queries = 0;
  mongoose.set("debug", () => { queries += 1; });
  const rows = [];
  const time = async (name, fn) => {
    const runs = [];
    let q = 0;
    for (let r = 0; r < 3; r += 1) {
      queries = 0;
      const t = process.hrtime.bigint();
      await fn();
      runs.push(Number(process.hrtime.bigint() - t) / 1e6);
      q = queries;
    }
    rows.push({ name, ms: Math.round(Math.min(...runs)), queries: q });
  };

  let prev;
  await time("first statement (no snapshot)", async () => { prev = await generateLandlordStatement(args(prevStart, prevEnd)); });
  const stmt = await LandlordStatement.create({
    business, property: property._id, landlord: landlord._id, periodStart: prevStart, periodEnd: prevEnd, statementNumber: `S-${Date.now()}`,
    status: "approved", approvedAt: prevEnd,
  });
  await LandlordStatementTenantBalance.insertMany(prev.metadata.rows.filter((r) => r.tenantId).map((r) => ({
    business, property: property._id, landlord: landlord._id, statement: stmt._id, periodEnd: prevEnd,
    tenant: r.tenantId, unit: r.unitId, tenantKey: `${r.unitId}:${r.tenantId}`, balanceCF: r.closingBalance,
  })));
  await createTestProcessedStatement({ property, landlord, company, periodStart: prevStart, periodEnd: prevEnd, sourceStatement: stmt._id, cutoffAt: prevEnd, status: "paid" });
  let cur;
  await time("next statement (live B/F)", async () => { cur = await generateLandlordStatement(args(curStart, now)); });
  await time("pre-approval checks", () => statementCloseChecks({ businessId: business, propertyId: property._id, landlordId: landlord._id, periodStart: curStart, periodEnd: now }));
  mongoose.set("debug", false);

  const table = [
    `${UNITS} units, ${invoices.length} bills, ${receipts.length} receipts; rows ${cur.metadata.rows.length}, adj ${cur.metadata.totals.priorPeriodAdjustment}`,
    ...rows.map((r) => `${r.name.padEnd(32)} ${String(r.ms).padStart(6)} ms  ${String(r.queries).padStart(4)} queries`),
  ].join("\n");
  if (process.env.PERF_OUT) fs.writeFileSync(process.env.PERF_OUT, table);
  else console.log(table);
}, 1_800_000);
