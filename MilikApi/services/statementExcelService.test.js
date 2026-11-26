import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import ExcelJS from "exceljs";
import LandlordStatement from "../models/LandlordStatement.js";
import { createTestCompany } from "../test/factories.js";
import { generateStatementExcel } from "./statementExcelService.js";

const cellText = (ws) => {
  const out = [];
  ws.eachRow((row) => out.push(row.values.slice(1).filter((v) => v !== null && v !== undefined && v !== "").map((v) => (v instanceof Date ? "DATE" : v))));
  return out;
};
const findRow = (rows, label) => rows.find((r) => r[0] === label);

const seedStatement = async (business, summary = {}) => {
  const _id = new mongoose.Types.ObjectId();
  await LandlordStatement.collection.insertOne({
    _id,
    business: business._id,
    statementNumber: "STMT-TEST-001",
    status: "approved",
    generatedAt: new Date("2026-11-30"),
    metadata: {
      statementType: "Final Statement",
      workspace: {
        propertyLabel: "Test Court",
        landlordLabel: "Jane Owner",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        rows: [
          { unit: "A1", accountNo: "T001", tenantName: "Tenant One", perMonth: 10000, openingBalance: 500, invoicedRent: 10000, invoicedTax: 1600, paidRent: 9000, paidTax: 1600, closingBalance: 1500, utilities: [{ key: "water", label: "Water", invoiced: 800, paid: 800 }] },
          { unit: "A2", accountNo: "T002", tenantName: "", perMonth: 12000, openingBalance: 0, invoicedRent: 0, paidRent: 0, closingBalance: 0, utilities: [] },
        ],
        utilityColumns: [{ key: "water", label: "Water", invoiced: 800, paid: 800 }],
        expenseRows: [{ date: "2026-11-10", description: "Plumbing repair", amount: 2500 }],
        directToLandlordRows: [{ date: "2026-11-05", unit: "A1", tenantName: "Tenant One", typeLabel: "Rent", receiptRef: "RCT-9", amount: 1000 }],
        summary: {
          settlementBasisLabel: "Rent Received",
          settlementBasisAmount: 9000,
          commissionAmount: 900,
          totalExpenses: 2500,
          netPayableToLandlord: 5600,
          netStatement: 5600,
          directToLandlordCollections: 1000,
          ...summary,
        },
      },
    },
  });
  return _id;
};

describe("landlord statement Excel export", () => {
  it("builds the schedule with dynamic columns, the sections and the summary from the snapshot", async () => {
    const company = await createTestCompany({ companyName: "Excel Test Agency" });
    const id = await seedStatement(company);
    const { buffer, filename } = await generateStatementExcel(id, company._id);
    expect(filename).toBe("Test Court - Landlord Statement - 01 Nov 2026 to 30 Nov 2026 - STMT-TEST-001.xlsx");

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.getWorksheet("Statement");
    const rows = cellText(ws);

    expect(rows[0][0]).toBe("Excel Test Agency");
    expect(rows.some((r) => String(r[0]).includes("LANDLORD STATEMENT — FINAL STATEMENT"))).toBe(true);
    // two-row header: Rent, Rent VAT and Water under both Invoiced and Received
    const sub = rows.find((r) => r.includes("Rent VAT"));
    expect(sub.filter((v) => v === "Rent VAT")).toHaveLength(2);
    expect(sub.filter((v) => v === "Water")).toHaveLength(2);

    // real numbers, not text
    const a1 = rows.find((r) => r[0] === "A1");
    expect(a1).toEqual(["A1", "T001", "Tenant One", 10000, 500, 10000, 1600, 800, 9000, 1600, 800, 1500]);
    expect(rows.find((r) => r[0] === "A2")[2]).toBe("VACANT");

    expect(rows.some((r) => r.includes("Plumbing repair") && r.includes(2500))).toBe(true);
    expect(rows.some((r) => r.includes("RCT-9") && r.includes(1000))).toBe(true);
    expect(findRow(rows, "Management commission").at(-1)).toBe(-900);
    expect(findRow(rows, "Manager will transfer to you").at(-1)).toBe(5600);
    expect(findRow(rows, "Total income this period").at(-1)).toBe(6600);
    // no frozen/split panes; the schedule header repeats on every printed page
    expect(ws.views[0]?.state).not.toBe("frozen");
    expect(ws.pageSetup.printTitlesRow).toMatch(/^\d+:\d+$/);
  });

  it("shows a landlord-owes-manager statement as a negative settlement", async () => {
    const company = await createTestCompany();
    const id = await seedStatement(company, { netPayableToLandlord: 0, netStatement: -3000, amountPayableByLandlordToManager: 3000, isNegativeStatement: true });
    const { buffer } = await generateStatementExcel(id, company._id);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const rows = cellText(wb.getWorksheet("Statement"));
    expect(findRow(rows, "Landlord owes manager").at(-1)).toBe(-3000);
  });

  it("refuses another company's statement", async () => {
    const a = await createTestCompany();
    const b = await createTestCompany();
    const id = await seedStatement(a);
    await expect(generateStatementExcel(id, b._id)).rejects.toMatchObject({ status: 404 });
  });
});
