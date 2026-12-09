// Turnover (percentage) rent for retail tenants. The tenant reports gross sales for a month; they owe
// the lease's percentage of sales above the breakpoint, on top of base rent:
//   natural breakpoint = monthly base rent ÷ percentage  (turnover rent only once the % beats base rent)
//   fixed breakpoint   = a set sales amount per month
// It is billed as a one-off rent invoice (RENT_CHARGE, billItemKey "turnover_rent"), so it gets the
// same VAT, landlord statement and commission treatment as rent. One report per lease per month; a
// month can be reported again only after its invoice has been cancelled.
import Lease from "../models/Lease.js";
import TenantInvoice from "../models/TenantInvoice.js";
import Unit from "../models/Unit.js";
import { createTenantInvoiceRecord, TURNOVER_RENT_KEY } from "../controllers/propertyController/tenantInvoices.js";

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const httpError = (status, message) => Object.assign(new Error(message), { status, statusCode: status });
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

export const resolveBreakpoint = ({ settings = {}, monthlyRent = 0 }) => {
  const pct = Number(settings.percentage || 0);
  if (settings.breakpointType === "fixed") return round2(settings.breakpointAmount);
  return pct > 0 ? round2(Number(monthlyRent || 0) / (pct / 100)) : 0;
};

export const computeTurnoverRent = ({ grossSales = 0, breakpoint = 0, percentage = 0 }) =>
  round2(Math.max(0, Number(grossSales || 0) - Number(breakpoint || 0)) * (Number(percentage || 0) / 100));

export const sanitizeTurnoverSettings = (raw = {}) => {
  const percentage = Number(raw.percentage || 0);
  if (raw.enabled && !(percentage > 0 && percentage <= 100)) throw httpError(400, "Turnover percentage must be between 0 and 100.");
  const breakpointType = raw.breakpointType === "fixed" ? "fixed" : "natural";
  const breakpointAmount = Math.max(0, Number(raw.breakpointAmount || 0));
  if (raw.enabled && breakpointType === "fixed" && !(breakpointAmount > 0)) throw httpError(400, "Enter the fixed breakpoint (monthly sales).");
  return { enabled: Boolean(raw.enabled), percentage, breakpointType, breakpointAmount };
};

/** Record one month's reported gross sales and bill the turnover rent it creates (if any). */
export const recordTurnoverReport = async ({ req, businessId, leaseId, periodStart, grossSales, note = "" }) => {
  const lease = await Lease.findOne({ _id: leaseId, ...(businessId ? { business: businessId } : {}) });
  if (!lease) throw httpError(404, "Lease not found");
  const settings = lease.turnoverRent || {};
  if (!settings.enabled) throw httpError(400, "Turnover rent is not set up on this lease.");

  const sales = round2(grossSales);
  if (!(sales >= 0) || !Number.isFinite(sales)) throw httpError(400, "Enter the gross sales for the month.");
  const raw = new Date(periodStart);
  if (Number.isNaN(raw.getTime())) throw httpError(400, "Choose the month the sales are for.");
  const start = new Date(raw.getFullYear(), raw.getMonth(), 1);
  if (start > new Date()) throw httpError(400, "Sales can't be reported for a future month.");
  const key = monthKey(start);

  // one live report per month
  const existing = (lease.turnoverReports || []).filter((r) => monthKey(new Date(r.periodStart)) === key);
  for (const report of existing) {
    if (!report.invoice) throw httpError(409, `Sales for ${report.periodLabel} were already reported (no turnover rent was due).`);
    const inv = await TenantInvoice.findById(report.invoice).select("status invoiceNumber").lean();
    if (inv && !["cancelled", "reversed"].includes(String(inv.status))) {
      throw httpError(409, `Sales for ${report.periodLabel} were already billed on ${inv.invoiceNumber}. Cancel that invoice to report again.`);
    }
  }

  const monthlyRent = Number(lease.rentAmount || 0);
  const breakpoint = resolveBreakpoint({ settings, monthlyRent });
  const percentage = Number(settings.percentage || 0);
  const turnoverRent = computeTurnoverRent({ grossSales: sales, breakpoint, percentage });
  const periodLabel = start.toLocaleDateString("en-GB", { month: "long", year: "numeric" });

  let invoice = null;
  if (turnoverRent > 0) {
    const unit = await Unit.findById(lease.unit).select("property").lean();
    const now = new Date();
    const created = await createTenantInvoiceRecord({
      req: { ...req, body: {} },
      payload: {
        business: String(lease.business),
        tenant: String(lease.tenant),
        unit: String(lease.unit),
        property: String(unit?.property || ""),
        category: "RENT_CHARGE",
        amount: turnoverRent,
        description: `Turnover rent — ${periodLabel} (${percentage}% of sales ${sales.toLocaleString("en-KE")} above ${breakpoint.toLocaleString("en-KE")})`,
        invoiceDate: now,
        bookingDate: now,
        dueDate: new Date(now.getFullYear(), now.getMonth(), Math.max(now.getDate(), Number(lease.paymentDueDay || 1))),
        idempotencyKey: `turnover_rent:${lease._id}:${key}:${existing.length}`,
        metadata: {
          billItemKey: TURNOVER_RENT_KEY,
          billItemLabel: "Turnover rent",
          leaseId: String(lease._id),
          turnoverPeriod: key,
          grossSales: sales,
          breakpoint,
          percentage,
        },
      },
    });
    invoice = created?.invoice || created;
  }

  lease.turnoverReports.push({
    periodStart: start,
    periodLabel,
    grossSales: sales,
    breakpoint,
    percentage,
    turnoverRent,
    invoice: invoice?._id || null,
    invoiceNumber: invoice?.invoiceNumber || "",
    note: String(note || "").trim().slice(0, 300),
    reportedAt: new Date(),
    reportedBy: req?.user?._id || req?.user?.id || null,
  });
  await lease.save();
  return { lease, report: lease.turnoverReports[lease.turnoverReports.length - 1], invoiceNumber: invoice?.invoiceNumber || "" };
};
