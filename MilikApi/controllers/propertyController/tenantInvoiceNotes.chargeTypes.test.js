// Debit notes from the plain Debit Note page used to drop each line's charge-type tags and mark every
// note "landlord money", so a lease fee / other charge entered there showed on the landlord statement.
// Now each line keeps its tags, mixed charge types become one note each, and a lease fee stays off
// the landlord statement — exactly like one raised on the Lease Fee page.
import { describe, it, expect } from "vitest";
import { callController } from "../../test/callController.js";
import { createTestLease, createTestChartOfAccounts, createTestUser } from "../../test/factories.js";
import { createTenantInvoiceNote } from "./tenantInvoices.js";
import TenantInvoiceNote from "../../models/TenantInvoiceNote.js";
import { generateLandlordStatement } from "../../services/landlordStatementService.js";

const LEASE_FEE = { billItemKey: "lease_fee", billItemLabel: "Lease Fee", includeInLandlordStatement: false };
const WATER = { billItemKey: "utility:water", billItemLabel: "Water", utilityType: "Water", statementUtilityType: "Water" };

describe("standalone debit note charge types", () => {
  it("splits mixed lines into one note per charge type, each tagged, and keeps the lease fee off the landlord statement", async () => {
    const leaseBundle = await createTestLease({});
    const { tenant, property, company, landlord, unit } = leaseBundle;
    await createTestChartOfAccounts(company._id);
    const user = await createTestUser({ company });

    const { statusCode, payload } = await callController(createTenantInvoiceNote, {
      user,
      body: {
        noteType: "DEBIT_NOTE", tenantId: String(tenant._id), propertyId: String(property._id), noteDate: new Date(),
        lines: [
          { category: "OTHER_CHARGE", description: "Lease Fee — agreement", amount: 1000, metadata: LEASE_FEE },
          { category: "UTILITY_CHARGE", description: "Water — Nov", amount: 450, metadata: WATER },
        ],
      },
    });
    expect(statusCode).toBe(201);
    expect(payload.notes).toHaveLength(2);

    const notes = await TenantInvoiceNote.find({ business: company._id, noteType: "DEBIT_NOTE" }).lean();
    const lease = notes.find((n) => n.category === "OTHER_CHARGE");
    const water = notes.find((n) => n.category === "UTILITY_CHARGE");
    expect(lease).toMatchObject({ amount: 1000 });
    expect(lease.metadata).toMatchObject({ billItemKey: "lease_fee", includeInLandlordStatement: false });
    expect(water).toMatchObject({ amount: 450 });
    expect(water.metadata).toMatchObject({ billItemKey: "utility:water", utilityType: "Water", includeInLandlordStatement: true });

    const now = new Date();
    const statement = await generateLandlordStatement({
      propertyId: String(property._id), landlordId: String(landlord._id),
      statementPeriodStart: new Date(now.getFullYear(), now.getMonth(), 1), statementPeriodEnd: now,
    });
    const row = statement.metadata.rows.find((r) => String(r.unitId) === String(unit._id));
    expect(row.invoicedWater).toBe(450);          // water in its own column
    expect(row.closingBalance).toBe(450);         // the lease fee is the manager's, not on the statement
  }, 90000);

  it("ignores a tag that doesn't fit the line's category", async () => {
    const { tenant, property, company } = await createTestLease({});
    await createTestChartOfAccounts(company._id);
    const user = await createTestUser({ company });
    await callController(createTenantInvoiceNote, {
      user,
      body: {
        noteType: "DEBIT_NOTE", tenantId: String(tenant._id), propertyId: String(property._id), noteDate: new Date(),
        lines: [{ category: "OTHER_CHARGE", description: "Other", amount: 300, metadata: WATER }],
      },
    });
    const note = await TenantInvoiceNote.findOne({ business: company._id }).lean();
    expect(note.metadata.billItemKey).toBeUndefined();
    expect(note.metadata.includeInLandlordStatement).toBe(false); // an untagged other charge is still the manager's
  }, 60000);
});
