import { describe, expect, it } from "vitest";
import { buildInvoiceNarration, buildNoteNarration } from "./invoiceNarrationUtils";
import { invoiceNarration, noteNarration } from "../../../MilikMobile/utils/invoiceNarration";

const date = "2026-09-05T09:00:00";
const INVOICES = [
  [{ category: "UTILITY_CHARGE", metadata: { utilityType: "Water" } }, "Utility Charge (Water) – September 2026"],
  [{ category: "UTILITY_CHARGE", metadata: { billItemLabel: "Garbage" } }, "Garbage – September 2026"],
  [{ category: "UTILITY_CHARGE" }, "Utility Charge – September 2026"],
  [{ category: "RENT_CHARGE", metadata: { utilityBreakdown: [{ label: "Water" }] } }, "Rent + Water – September 2026"],
  [{ category: "OTHER_CHARGE", metadata: { billItemKey: "lease_fee" } }, "Lease Fee – September 2026"],
];

const other = (fields) => ({ category: "OTHER_CHARGE", noteNumber: "DN00020", ...fields });
const LEASE = { billItemKey: "lease_fee", billItemLabel: "Lease Fee" };
const NOTES = [
  [other({ metadata: LEASE, description: "Debit Note – standalone" }), false, "Lease Fee – DN00020"],
  [other({ metadata: { billItemKey: "lease_fee" } }), false, "Lease Fee – DN00020"],
  [other({ metadata: LEASE, description: "Lease Fee — renewal" }), false, "Lease Fee — renewal – DN00020"],
  [other({ metadata: LEASE, description: "Renewal 2027" }), false, "Lease Fee (Renewal 2027) – DN00020"],
  [other({ metadata: { billItemLabel: "Other Charge" }, description: "Lost key" }), false, "Lost key – DN00020"],
  [other({ description: "Debit note - standalone charge" }), false, "Debit Note – DN00020"],
  [other({ description: "Debit Note — DN00020", lines: [{ description: "Lease Fee" }, { description: "Lost key" }] }), false, "Lease Fee + Lost key – DN00020"],
  [other({ metadata: LEASE, noteNumber: "CN1", sourceInvoiceNumber: "INV9" }), true, "Lease Fee Credit – CN1 (against INV9)"],
  [{ category: "UTILITY_CHARGE", noteNumber: "DN1", metadata: { utilityType: "water" } }, false, "Water Charge – DN1"],
  [{ category: "RENT_CHARGE", noteNumber: "CN2" }, true, "Rent Credit – CN2"],
];

describe("statement wording, web and mobile app alike", () => {
  it.each(INVOICES)("invoice %#", (inv, expected) => {
    expect(buildInvoiceNarration({ ...inv, invoiceDate: date })).toBe(expected);
    expect(invoiceNarration(inv, new Date(date))).toBe(expected);
  });
  it.each(NOTES)("note %#", (note, isCredit, expected) => {
    expect(buildNoteNarration(note, isCredit)).toBe(expected);
    expect(noteNarration(note, isCredit)).toBe(expected);
  });
});
