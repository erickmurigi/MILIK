import { describe, expect, it } from "vitest";
import { buildBillTrace, sumAppliedToBills } from "./allocationTrace";

const paid = (id, appliedAmount, receiptDate = "2026-12-09") => [id, [{ invoiceId: id, appliedAmount, receiptDate }]];

describe("buildBillTrace", () => {
  it("finds payments made to a debit note through its lines", () => {
    const note = { _id: "note", noteType: "DEBIT_NOTE", amount: 1500, outstanding: null, lines: [{ _id: "l1" }, { _id: "l2" }] };
    expect(buildBillTrace(note, new Map([paid("l1", 1000), paid("l2", 500)]))).toMatchObject({ appliedAmount: 1500, outstandingAmount: 0 });
    expect(buildBillTrace(note, new Map([paid("l1", 1000)]))).toMatchObject({ appliedAmount: 1000, outstandingAmount: 500 });
  });

  it("finds payments made to a debit note without lines", () => {
    expect(buildBillTrace({ _id: "note", noteType: "DEBIT_NOTE", amount: 900 }, new Map([paid("note", 900)])).outstandingAmount).toBe(0);
  });

  it("keeps an invoice's stored zero balance and falls back when there is none", () => {
    expect(buildBillTrace({ _id: "i", amount: 1000, outstanding: 0 }, new Map()).outstandingAmount).toBe(0);
    expect(buildBillTrace({ _id: "i", amount: 1000, outstanding: null }, new Map([paid("i", 400)])).outstandingAmount).toBe(600);
  });

  it("never shows a credit note as owed", () => {
    expect(buildBillTrace({ _id: "c", noteType: "CREDIT_NOTE", amount: 700 }, new Map()).outstandingAmount).toBe(0);
  });
});

it("leaves money held for later out of the applied total", () => {
  expect(sumAppliedToBills([{ invoiceId: "a", appliedAmount: 13500 }, { invoiceId: "b", appliedAmount: 1000 }, { invoiceId: "", appliedAmount: 1000 }])).toBe(14500);
});
