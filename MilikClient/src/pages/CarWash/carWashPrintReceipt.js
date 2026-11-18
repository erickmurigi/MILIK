// Shared "print this job's receipt" logic — extracted out of CarWashJobs.jsx so CarWashCustomers.jsx's
// settle-payment modal can print the exact same receipt right after recording a payment, instead of
// duplicating this (or leaving its own payment flow with no print at all).
import { printDocument } from "../../utils/printKit";
import { fmtDateTime } from "../../utils/dates";
import { toast } from "react-toastify";

export const printJobReceipt = (job, { currentCompany, branchName = "" } = {}) => {
  const fmtAmt = (n) => Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const isCarpet = job.jobType === "carpet";
  const price = Number(job.price || 0);
  const discount = Number(job.discountAmount || 0);
  const total = Math.max(0, price - discount);
  const taxAmt = Number(job.taxAmount || 0);
  const paid = job.paymentStatus === "paid";
  const staff = Array.isArray(job.assignedStaff) && job.assignedStaff.length
    ? job.assignedStaff.map((s) => s?.name || s).join(", ")
    : "";
  const lines = Array.isArray(job.serviceLines) && job.serviceLines.length > 1
    ? job.serviceLines.map((l) => ({ name: l.serviceName || "—", amount: l.price }))
    : [{ name: Array.isArray(job.serviceLines) && job.serviceLines.length === 1 ? job.serviceLines[0].serviceName : (job.serviceName || "—"), amount: price }];

  const printed = printDocument({
    company: currentCompany,
    docType: "Receipt",
    docNumber: job.jobNumber || "",
    status: paid ? { label: "Paid", tone: "success" } : { label: "Unpaid", tone: "danger" },
    watermark: paid ? "PAID" : "",
    meta: [["Date", fmtDateTime(job.createdAt)], ...(branchName ? [["Branch", branchName]] : [])],
    parties: [
      { heading: "Customer", name: job.customerName || "Walk-in customer", lines: [job.phone || ""] },
      { heading: isCarpet ? "Item" : "Vehicle", name: isCarpet ? (job.itemDescription || "—") : (job.plateNumber || "—"), lines: [staff ? `Staff: ${staff}` : ""] },
    ],
    table: {
      columns: [
        { label: "Service", value: (l) => l.name },
        { label: "Amount (KES)", align: "right", value: (l) => fmtAmt(l.amount) },
      ],
      rows: lines,
    },
    totals: [
      ...(discount > 0 ? [{ label: "Discount", value: `- KES ${fmtAmt(discount)}` }] : []),
      ...(taxAmt > 0 ? [{ label: "VAT (incl.)", value: `KES ${fmtAmt(taxAmt)}` }] : []),
      { label: "Total", value: `KES ${fmtAmt(total)}`, hero: true },
    ],
    amountWords: { amount: total, currency: currentCompany?.baseCurrency || "KES" },
    stamp: true,
    footerNote: "Thank you for visiting us!",
  });
  if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
};
