// What to look at before a landlord statement is approved (Dec 2026). Warnings only — nothing here
// blocks approving: anything missed simply lands on the next statement. Each check is something
// that changes THIS statement's payout if it is sorted out first:
//   1. Draft landlord vouchers — the statement only deducts approved/paid ones, so the landlord
//      would be paid in full now and the expense deducted next month (the "overpaid" complaint).
//   2. Meter readings not yet billed — the tenant's water/power is missing from this statement.
//   3. Tenant money not applied to an open bill — collected but not counted as received, so the
//      landlord is paid less than was collected (and commission on it is missed).
import mongoose from "mongoose";
import PaymentVoucher from "../models/PaymentVoucher.js";
import MeterReading from "../models/MeterReading.js";
import RentPayment from "../models/RentPayment.js";
import TenantInvoice from "../models/TenantInvoice.js";

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const oid = (v) => new mongoose.Types.ObjectId(String(v));
// the same voucher categories generateLandlordStatement deducts
const LANDLORD_VOUCHER_CATEGORIES = ["landlord_maintenance", "landlord_other", "manager_property"];

export const statementCloseChecks = async ({ businessId, propertyId, landlordId, periodStart, periodEnd }) => {
  const business = oid(businessId);
  const property = oid(propertyId);
  const end = new Date(periodEnd);

  // Round 1, in parallel. Open bills come first for the unapplied-money check: there are few of
  // them (indexed by property + status), so only their tenants' receipts are read next — never
  // the property's whole receipt history.
  const [draftVouchers, unbilledReadings, owed] = await Promise.all([
    PaymentVoucher.find({
      business,
      status: "draft",
      category: { $in: LANDLORD_VOUCHER_CATEGORIES },
      sourceProcessedStatement: null,
      // created in the period: approving it now still lands it on THIS statement (it deducts
      // vouchers created/approved/paid in the period); an older draft would land next time anyway
      createdAt: { $gte: new Date(periodStart), $lte: end },
      $and: [
        { $or: [{ property }, { "lines.property": property }] },
        { $or: [{ landlord: oid(landlordId) }, { landlord: null }, { landlord: { $exists: false } }] },
      ],
    }).select("_id voucherNo amount narration").sort({ createdAt: 1 }).lean(),
    // drafts, plus scheduled readings whose billing period began by the statement end (the daily job
    // should have billed those; one still waiting means it failed, e.g. the tenant moved out)
    MeterReading.find({
      business, property, readingDate: { $lte: end },
      $or: [{ status: "draft" }, { status: "scheduled", scheduledFor: { $lte: end } }],
    })
      .select("_id unit utilityType billingPeriod amount").populate("unit", "unitNumber").sort({ readingDate: 1 }).lean(),
    TenantInvoice.aggregate([
      { $match: { business, property, status: { $in: ["pending", "partially_paid"] }, outstanding: { $gt: 0.009 }, invoiceDate: { $lte: end } } },
      { $group: { _id: "$tenant", owed: { $sum: "$outstanding" } } },
    ]),
  ]);

  // Round 2, only when someone owes: their unapplied money (indexed by business + tenant)
  let unappliedTenants = [];
  if (owed.length) {
    const unapplied = await RentPayment.aggregate([
      { $match: {
        business, tenant: { $in: owed.map((o) => o._id) }, isConfirmed: true, isCancelled: { $ne: true }, isReversed: { $ne: true },
        reversalOf: null, isCancellationEntry: { $ne: true }, "allocationSummary.unapplied": { $gt: 0.009 }, paymentDate: { $lte: end },
      } },
      { $group: { _id: "$tenant", unapplied: { $sum: "$allocationSummary.unapplied" } } },
      { $lookup: { from: "tenants", localField: "_id", foreignField: "_id", as: "t", pipeline: [{ $project: { name: 1 } }] } },
    ]);
    const owedBy = new Map(owed.map((o) => [String(o._id), Number(o.owed || 0)]));
    unappliedTenants = unapplied
      .map((u) => {
        const due = owedBy.get(String(u._id)) || 0;
        return { tenantId: u._id, name: u.t?.[0]?.name || "Tenant", unapplied: r2(u.unapplied), owed: r2(due), couldApply: r2(Math.min(u.unapplied, due)) };
      })
      .filter((t) => t.couldApply > 0)
      .sort((a, b) => b.couldApply - a.couldApply);
  }

  const warnings = [];
  if (draftVouchers.length) {
    const total = r2(draftVouchers.reduce((s, v) => s + Number(v.amount || 0), 0));
    warnings.push({
      key: "draft_vouchers",
      title: `${draftVouchers.length} landlord voucher${draftVouchers.length === 1 ? "" : "s"} still in draft`,
      detail: "Only approved vouchers are deducted. Approve them first, or they will be deducted on the next statement.",
      amount: total,
      link: "/financial/payment-vouchers",
      items: draftVouchers.slice(0, 5).map((v) => ({ ref: v.voucherNo, amount: r2(v.amount), note: v.narration || "" })),
    });
  }
  if (unbilledReadings.length) {
    warnings.push({
      key: "unbilled_readings",
      title: `${unbilledReadings.length} meter reading${unbilledReadings.length === 1 ? "" : "s"} not yet billed`,
      detail: "These utilities are not on the tenants' bills yet, so they are missing from this statement.",
      amount: r2(unbilledReadings.reduce((s, m) => s + Number(m.amount || 0), 0)),
      link: "/meter-readings",
      items: unbilledReadings.slice(0, 5).map((m) => ({ ref: `${m.unit?.unitNumber || "Unit"} · ${m.utilityType || ""} · ${m.billingPeriod || ""}`, amount: r2(m.amount) })),
    });
  }
  if (unappliedTenants.length) {
    warnings.push({
      key: "unapplied_money",
      title: `${unappliedTenants.length} tenant${unappliedTenants.length === 1 ? " has" : "s have"} money not applied to an open bill`,
      detail: "It is collected but not counted as received on this statement. Allocate it to the open bills first.",
      amount: r2(unappliedTenants.reduce((s, t) => s + t.couldApply, 0)),
      link: "/receipts",
      items: unappliedTenants.slice(0, 5).map((t) => ({ ref: t.name, amount: t.couldApply })),
    });
  }
  return { cutoffAt: end, warnings };
};

export default { statementCloseChecks };
