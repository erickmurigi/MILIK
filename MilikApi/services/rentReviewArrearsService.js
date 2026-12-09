// Backdated rent reviews: when a review takes effect from a date in the past, the rent periods already
// billed at the old rent are short (or over-billed, for a decrease). This works out the difference per
// billed period and bills it once:
//   - increase → ONE rent invoice (RENT_CHARGE, billItemKey "rent_review_arrears") for the total, so the
//     difference gets exactly the same VAT, landlord statement and commission treatment as rent;
//   - decrease → a credit note against each over-billed invoice, capped at what is still open on it.
// It never touches the original invoices. A review is billed once: the arrears invoice has a fixed
// idempotency key, credit notes are tagged with the review, and the review records when it was billed.
import mongoose from "mongoose";
import Lease from "../models/Lease.js";
import TenantInvoice from "../models/TenantInvoice.js";
import TenantInvoiceNote from "../models/TenantInvoiceNote.js";
import Unit from "../models/Unit.js";
import { createTenantInvoiceRecord, createTenantInvoiceNote, RENT_REVIEW_ARREARS_KEY } from "../controllers/propertyController/tenantInvoices.js";

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const httpError = (status, message) => Object.assign(new Error(message), { status, statusCode: status });
const TAKE_ON_SOURCES = ["tenant_take_on_balance", "tenant_opening_balance", "opening_balance"];
const PERIOD_MONTHS = { monthly: 1, quarterly: 3, semi_annual: 6, semiannual: 6, biannual: 6, half_yearly: 6, annual: 12, annually: 12, yearly: 12 };

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const periodMonthsOf = (invoice) => {
  const key = String(invoice?.metadata?.billingPeriodKey || String(invoice?.metadata?.periodKey || "").split(":")[0] || "monthly").toLowerCase();
  return PERIOD_MONTHS[key] || 1;
};
const periodStartOf = (invoice) => new Date(invoice?.metadata?.periodStartDate || invoice?.invoiceDate);
const monthLabel = (d) => new Date(d).toLocaleDateString("en-GB", { month: "short", year: "numeric" });

/** The rent actually billed on an invoice, before tax (a combined rent + utility invoice counts its rent part only). */
const billedRentOf = (invoice) => {
  const entered = Number(invoice?.taxSnapshot?.enteredAmount || 0) > 0 ? Number(invoice.taxSnapshot.enteredAmount) : Number(invoice?.amount || 0);
  const isCombined = String(invoice?.metadata?.billItemKey || "").toLowerCase() === "rent_utility:combined";
  return round2(isCombined ? entered - Number(invoice?.metadata?.utilityAmount || 0) : entered);
};

const loadLeaseAndReview = async ({ businessId, leaseId, reviewId }) => {
  const lease = await Lease.findOne({ _id: leaseId, ...(businessId ? { business: businessId } : {}) }).lean();
  if (!lease) throw httpError(404, "Lease not found");
  const review = (lease.rentReviewRecords || []).find((r) => r.id === reviewId);
  if (!review) throw httpError(404, "Rent review not found");
  if (review.status !== "Applied") throw httpError(400, "Apply the rent review first — arrears are worked out from the rent it set.");
  return { lease, review };
};

/** What a backdated review still owes (or over-billed), period by period. Read-only. */
export const previewRentReviewArrears = async ({ businessId, leaseId, reviewId }) => {
  const { lease, review } = await loadLeaseAndReview({ businessId, leaseId, reviewId });
  const effectiveFrom = startOfDay(review.effectiveDate);
  const appliedAt = new Date(review.appliedAt || Date.now());
  const newRent = Number(review.resultingRent || 0);

  const invoices = await TenantInvoice.find({
    business: lease.business,
    tenant: lease.tenant,
    unit: lease.unit,
    category: "RENT_CHARGE",
    status: { $nin: ["cancelled", "reversed"] },
    "metadata.billItemKey": { $ne: RENT_REVIEW_ARREARS_KEY },
    "metadata.sourceTransactionType": { $nin: TAKE_ON_SOURCES },
    invoiceDate: { $lte: appliedAt },
  })
    .select("invoiceNumber amount invoiceDate taxSnapshot metadata status")
    .sort({ invoiceDate: 1 })
    .lean();

  const lines = invoices
    .filter((inv) => periodStartOf(inv) >= effectiveFrom && periodStartOf(inv) <= appliedAt)
    .map((inv) => {
      const months = periodMonthsOf(inv);
      const billedRent = billedRentOf(inv);
      const expectedRent = round2(newRent * months);
      return {
        invoiceId: String(inv._id),
        invoiceNumber: inv.invoiceNumber,
        period: monthLabel(periodStartOf(inv)),
        months,
        billedRent,
        expectedRent,
        difference: round2(expectedRent - billedRent),
      };
    })
    .filter((line) => Math.abs(line.difference) >= 0.5);

  const total = round2(lines.reduce((sum, l) => sum + l.difference, 0));
  return {
    leaseId: String(lease._id),
    reviewId: review.id,
    effectiveDate: review.effectiveDate,
    previousRent: Number(review.previousRent || 0),
    resultingRent: newRent,
    direction: total >= 0 ? "increase" : "decrease",
    lines,
    total,
    billed: Boolean(review.arrearsBilledAt),
    billedAt: review.arrearsBilledAt || null,
    billedDocuments: review.arrearsDocuments || [],
  };
};

// Runs an Express-style controller in-process (same approach meterReadings.js uses for batch actions)
const invokeController = (handler, req) =>
  new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { if (this.statusCode >= 400) reject(httpError(this.statusCode, payload?.message || "Request failed")); else resolve(payload); return this; },
    };
    Promise.resolve(handler(req, res, (err) => (err ? reject(err) : resolve(null)))).catch(reject);
  });

/** Bill a backdated review's difference once. `req` is the caller's request (for the user and company). */
export const billRentReviewArrears = async ({ req, businessId, leaseId, reviewId }) => {
  const preview = await previewRentReviewArrears({ businessId, leaseId, reviewId });
  if (preview.billed) throw httpError(409, "This rent review's arrears have already been billed.");
  if (!preview.lines.length) throw httpError(400, "Nothing to bill — every period since the effective date is already at the new rent.");

  const lease = await Lease.findById(leaseId).select("business tenant unit").lean();
  const unit = await Unit.findById(lease.unit).select("property unitNumber").lean();
  const documents = [];
  let billedTotal = 0;
  const skipped = [];

  if (preview.total > 0) {
    // Only the periods that are short: an over-billed period inside an increase is left as it is
    const shortLines = preview.lines.filter((l) => l.difference > 0);
    const amount = round2(shortLines.reduce((s, l) => s + l.difference, 0));
    const periods = shortLines.length === 1 ? shortLines[0].period : `${shortLines[0].period} – ${shortLines[shortLines.length - 1].period}`;
    const now = new Date();
    const created = await createTenantInvoiceRecord({
      req: { ...req, body: {} },
      payload: {
        business: String(lease.business),
        tenant: String(lease.tenant),
        unit: String(lease.unit),
        property: String(unit?.property || ""),
        category: "RENT_CHARGE",
        amount,
        description: `Rent review arrears — ${periods} (new rent ${preview.resultingRent.toLocaleString("en-KE")} from ${new Date(preview.effectiveDate).toLocaleDateString("en-GB")})`,
        invoiceDate: now,
        bookingDate: now,
        dueDate: now,
        idempotencyKey: `rent_review_arrears:${leaseId}:${reviewId}`,
        metadata: {
          billItemKey: RENT_REVIEW_ARREARS_KEY,
          billItemLabel: "Rent review arrears",
          rentReviewId: reviewId,
          leaseId: String(leaseId),
          arrearsLines: shortLines.map((l) => ({ invoiceNumber: l.invoiceNumber, period: l.period, difference: l.difference })),
        },
      },
    });
    const invoice = created?.invoice || created;
    documents.push(invoice.invoiceNumber);
    billedTotal = amount;
  } else {
    // Decrease: credit each over-billed invoice, never more than is still open on it
    for (const line of preview.lines.filter((l) => l.difference < 0)) {
      const already = await TenantInvoiceNote.exists({ sourceInvoice: line.invoiceId, "metadata.rentReviewId": reviewId, status: { $ne: "reversed" } });
      if (already) continue;
      try {
        const payload = await invokeController(createTenantInvoiceNote, {
          ...req,
          body: {
            noteType: "CREDIT_NOTE",
            sourceInvoiceId: line.invoiceId,
            amount: Math.abs(line.difference),
            description: `Rent review credit — ${line.period} (new rent ${preview.resultingRent.toLocaleString("en-KE")})`,
            noteDate: new Date(),
            metadata: { rentReviewId: reviewId, leaseId: String(leaseId) },
          },
        });
        const note = payload?.note || payload;
        if (note?.noteNumber) documents.push(note.noteNumber);
        billedTotal = round2(billedTotal + line.difference);
      } catch (err) {
        // usually a paid invoice with nothing left to credit — the tenant's overpayment stays as credit
        skipped.push({ invoiceNumber: line.invoiceNumber, reason: err?.message || "Could not credit" });
      }
    }
  }

  if (documents.length) {
    await Lease.updateOne(
      { _id: leaseId, "rentReviewRecords.id": reviewId },
      { $set: { "rentReviewRecords.$.arrearsBilledAt": new Date(), "rentReviewRecords.$.arrearsTotal": billedTotal, "rentReviewRecords.$.arrearsDocuments": documents } }
    );
  }
  return { ...preview, billed: documents.length > 0, billedTotal, documents, skipped };
};

export const isValidId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
