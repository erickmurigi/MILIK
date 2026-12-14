// Mobile "Overdue invoices" bugs: a reversed invoice opened as "Invoice not found", debit notes
// (listed with invoices) could not be opened by id, and open debit notes leaked into Paid/Reversed lists.
import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { getTenantInvoiceById, getTenantInvoicesList } from "./tenantInvoices.js";
import TenantInvoiceNote from "../../models/TenantInvoiceNote.js";
import { callController } from "../../test/callController.js";
import { createTestLease, createTestUser } from "../../test/factories.js";
import { createTestTenantInvoice } from "../../test/factories.payments.js";

const daysAgo = (n) => new Date(Date.now() - n * 86400000);

const setup = async () => {
  const { tenant, unit, property, company, landlord } = await createTestLease({});
  const user = await createTestUser({ company });
  const invoice = (extra) => createTestTenantInvoice({
    company, property, landlord, tenant, unit, category: "RENT_CHARGE", amount: 1000,
    status: "pending", postingStatus: "posted", invoiceDate: daysAgo(40), dueDate: daysAgo(30), ...extra,
  });
  const debitNote = async (extra = {}) => {
    const _id = new mongoose.Types.ObjectId();
    await TenantInvoiceNote.collection.insertOne({
      _id, business: company._id, property: property._id, landlord: landlord._id, tenant: tenant._id, unit: unit._id,
      noteNumber: `DN-${String(_id).slice(-4)}`, noteType: "DEBIT_NOTE", category: "OTHER_CHARGE", amount: 300,
      description: "Key replacement", noteDate: daysAgo(20), status: "posted", postingStatus: "posted", outstanding: 300,
      metadata: {}, lines: [], createdAt: daysAgo(20), ...extra,
    });
    return _id;
  };
  return { company, tenant, user, invoice, debitNote };
};

describe("invoice statuses on lists and detail", () => {
  it("opens a reversed invoice as reversed instead of 'Invoice not found'", async () => {
    const { user, invoice } = await setup();
    const reversed = await invoice({ status: "reversed", postingStatus: "reversed" });
    const res = await callController(getTenantInvoiceById, { user, params: { id: String(reversed._id) } });
    expect(res.statusCode).toBe(200);
    expect(res.payload.status).toBe("reversed");
  });

  it("keeps reversed invoices out of Issued and Overdue lists", async () => {
    const { user, tenant, invoice } = await setup();
    const live = await invoice();
    await invoice({ status: "reversed", postingStatus: "reversed" });
    for (const status of ["Issued", "Overdue"]) {
      const res = await callController(getTenantInvoicesList, { user, query: { status, tenant: String(tenant._id), limit: 40, includeSnapshots: "true" } });
      const ids = (res.payload.data || []).filter((r) => r.noteType !== "DEBIT_NOTE").map((r) => String(r._id));
      expect(ids).toEqual([String(live._id)]);
    }
  });

  it("opens a debit note by id", async () => {
    const { user, debitNote } = await setup();
    const id = await debitNote();
    const res = await callController(getTenantInvoiceById, { user, params: { id: String(id) } });
    expect(res.statusCode).toBe(200);
    expect(String(res.payload._id)).toBe(String(id));
    expect(res.payload.category).toBe("DEBIT_NOTE");
  });

  it("only adds open debit notes to lists of unpaid items", async () => {
    const { user, tenant, invoice, debitNote } = await setup();
    await invoice();
    const noteId = String(await debitNote());
    const list = async (status) => {
      const res = await callController(getTenantInvoicesList, { user, query: { ...(status ? { status } : {}), tenant: String(tenant._id), limit: 40, includeSnapshots: "true" } });
      return (res.payload.data || []).map((r) => String(r._id));
    };
    expect(await list("Issued")).toContain(noteId);
    expect(await list("Overdue")).toContain(noteId); // note date 20 days ago is past due
    expect(await list("paid")).not.toContain(noteId);
    expect(await list("reversed")).not.toContain(noteId);
  });
});
