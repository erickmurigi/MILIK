import { describe, expect, it } from "vitest";
import { buildTenantGroups, describeChange, sumRows } from "./statementAllocationRows";

const base = { tenantId: "t", tenantName: "Esther", unitNumber: "TW3", propertyName: "Tickways", tenantBalance: 1000, bookingDate: "2026-12-01", transactionDate: "2026-12-15" };
const receipt = {
  ...base, _id: "r1", type: "payment", status: "confirmed", refNumber: "REC1", amount: 11500,
  allocations: [
    { invoice: "i1", invoiceNumber: "INV1", category: "RENT_CHARGE", appliedAmount: 9000, afterOutstanding: 1000 },
    { invoice: "line1", invoiceNumber: "DN1", category: "OTHER_CHARGE", priorityGroup: "debit_note", appliedAmount: 1000 },
    { invoice: null, prepaymentLabel: "Rent Prepayment", appliedAmount: 1500 },
  ],
};
const rent = { ...base, _id: "i1", type: "invoice", subType: "RENT_CHARGE", status: "partially_paid", refNumber: "INV1", amount: 10000, outstanding: 1000 };
const note = { ...base, _id: "n1", type: "debit_note", subType: "OTHER_CHARGE", status: "paid", refNumber: "DN1", amount: 1000, outstanding: 0, lines: [{ _id: "line1" }] };
const reversed = { ...receipt, _id: "r2", refNumber: "REC2", status: "reversed" };
const used = { ...base, _id: "hist-1", type: "payment", status: "recognized", amount: 700, description: "Rent Prepayment", _historical: true, allocations: null, _recognizedInvoiceNumber: "INV1" };

describe("buildTenantGroups", () => {
  it("gives each receipt one row, saying what it paid and what is left", () => {
    const [group] = buildTenantGroups([receipt, rent, note]);
    expect(group.rows).toHaveLength(3);
    expect(group.balance).toBe(1000);
    expect(group.rows.find((r) => r.number === "REC1")).toMatchObject({
      details: "Rent 9,000, Debit note 1,000, Rent Prepayment 1,500", paid: 11500, movedMonth: false, status: { label: "1,500 not allocated" },
    });
  });

  it("shows what paid a bill, including a debit note paid through its line", () => {
    const [{ rows }] = buildTenantGroups([receipt, rent, note], { type: "debit_note" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: { label: "Paid" }, paidBy: [{ receiptNumber: "REC1", amount: 1000 }] });
  });

  it("flags money counted on another month's statement", () => {
    const [{ rows }] = buildTenantGroups([{ ...receipt, bookingDate: "2026-11-15" }]);
    expect(rows[0].movedMonth).toBe(true);
  });

  it("hides reversed receipts by default and never adds them, or a used advance, to the totals", () => {
    expect(buildTenantGroups([reversed])).toEqual([]);
    const [{ rows }] = buildTenantGroups([receipt, rent, reversed, used], { showReversed: true });
    expect(rows).toHaveLength(4);
    expect(sumRows(rows)).toEqual({ billed: 10000, paid: 11500 });
  });
});

it("describes a reallocation as before and after", () => {
  expect(describeChange({
    action: "payment_reallocated",
    metadata: {
      previousAllocations: [{ invoiceNumber: "INV1", appliedAmount: 5000 }],
      newAllocations: [{ invoiceNumber: "INV2", appliedAmount: 4000 }, { appliedAmount: 1000 }],
    },
  })).toBe("INV1 5,000 → INV2 4,000, Not allocated 1,000");
});
