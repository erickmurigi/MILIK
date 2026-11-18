// Payment evidence attachments (Phileo acceptance test 6.5, "attach a bank slip or screenshot") —
// multer itself isn't exercised here (it's third-party, well-tested, and callController bypasses the
// HTTP layer entirely); `req.file` is passed directly the same shape multer would leave it in. The
// one thing this must prove: attaching evidence is purely additive bookkeeping — it never touches
// payment.status, so a pending payment stays pending and a paid one stays paid.
import { describe, it, expect } from "vitest";
import { callController } from "../../../test/callController.js";
import { createTestCompany, createTestUser } from "../../../test/factories.js";
import SaleListing from "../models/SaleListing.js";
import SaleBuyer from "../models/SaleBuyer.js";
import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import { uploadPaymentEvidence, deletePaymentEvidence } from "./paymentsController.js";

let seq = 0;

const setup = async () => {
  const company = await createTestCompany({ modules: { propertySale: true } });
  const user = await createTestUser({ company });
  const business = company._id;
  const call = (fn, opts = {}) => callController(fn, { user, ...opts });
  const n = ++seq;
  const listing = await SaleListing.create({ business, listingNumber: `L-EV-${n}`, title: `Unit ${n}`, askingPrice: 1_000_000, unitNumber: `U${n}` });
  const buyer = await SaleBuyer.create({ business, buyerNumber: `B-EV-${n}`, fullName: `Buyer ${n}`, phone: `0722001${n}` });
  const deal = await SaleDeal.create({ business, dealNumber: `D-EV-${n}`, listing: listing._id, buyer: buyer._id, agreedPrice: 1_000_000, status: "active" });
  const payment = await SalePayment.create({
    business, deal: deal._id, paymentNumber: `PMT-EV-${n}`, amount: 100_000, status: "pending",
  });
  const fakeFile = { filename: `fake-${n}.pdf`, originalname: "bank-slip.pdf", mimetype: "application/pdf", size: 2048 };
  return { call, payment, fakeFile };
};

describe("Payment evidence attachments", () => {
  it("attaches evidence to a pending payment without changing its status", async () => {
    const { call, payment, fakeFile } = await setup();

    const res = await call(uploadPaymentEvidence, {
      params: { id: String(payment._id) }, body: { label: "Bank Slip" }, file: fakeFile,
    });
    expect(res.statusCode).toBe(201);
    expect(res.payload).toMatchObject({ label: "Bank Slip", originalName: "bank-slip.pdf" });

    const reloaded = await SalePayment.findById(payment._id).lean();
    expect(reloaded.status).toBe("pending"); // evidence alone never confirms a payment
    expect(reloaded.attachments).toHaveLength(1);
  });

  it("rejects when no file is sent", async () => {
    const { call, payment } = await setup();
    await expect(
      call(uploadPaymentEvidence, { params: { id: String(payment._id) }, body: {} })
    ).rejects.toThrow(/No file uploaded/);
  });

  it("deletes an attachment", async () => {
    const { call, payment, fakeFile } = await setup();
    const uploaded = await call(uploadPaymentEvidence, { params: { id: String(payment._id) }, file: fakeFile });

    await call(deletePaymentEvidence, { params: { id: String(payment._id), docId: String(uploaded.payload._id) } });

    const reloaded = await SalePayment.findById(payment._id).lean();
    expect(reloaded.attachments).toHaveLength(0);
  });
});
