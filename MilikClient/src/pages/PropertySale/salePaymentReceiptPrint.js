// Printing for SalePaymentReceipt — kept out of the page file so the page stays a pure component module.
import { saleApi } from "../../services/propertySaleApi";
import { fmtDate } from "../../utils/dates";
import { printDocument } from "../../utils/printKit";
import { toast } from "react-toastify";
import { POPUP_BLOCKED, money } from "./salePrint";

export const fmtKES  = (n) => new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", minimumFractionDigits: 2 }).format(Number(n) || 0);
export const fmtLabel = (s) => String(s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export const kes = (n) => `KES ${money(n)}`;

// A payment's `allocations` splits its amount across the deal's purchase price and any additional
// charges (Water Deposit, Survey Fee, etc.) — same idea as PMS's RentPayment.allocationSummary, and
// the receipt should itemize it the same way PMS's receiptPdfService does (one row per charge type)
// rather than a single lump "Payment for X" line that hides what was actually collected.
export const allocationRowsFor = (payment, propertyName) => {
  const allocations = Array.isArray(payment.allocations) ? payment.allocations.filter((a) => Number(a.amount) > 0.009) : [];
  if (!allocations.length) {
    return [{ label: `Payment for ${propertyName}`, sub: payment.notes || "", amount: payment.amount }];
  }
  const deal = payment.deal || {};
  const labelFor = (chargeType) =>
    chargeType === "purchase_price" ? "Purchase Price" : (deal.additionalCharges || []).find((c) => c.chargeType === chargeType)?.label || fmtLabel(chargeType);
  return allocations.map((a) => ({ label: labelFor(a.chargeType), sub: "", amount: a.amount }));
};

export const printReceipt = (company, payment, T, win = null) => {
  const deal = payment.deal || {};
  const buyer = deal.buyer || {};
  const listing = deal.listing || {};
  // Payment statuses: "pending" | "paid" | "cancelled" (voided). Only "paid" is a valid receipt.
  const isVoid = payment.status === "cancelled";
  const isPending = payment.status === "pending";
  const propertyName = listing.title || listing.listingNumber || "Property";
  const rows = allocationRowsFor(payment, propertyName);
  const printed = printDocument({
    win,
    company,
    docType: "Payment Receipt",
    docNumber: payment.paymentNumber || "",
    status: isVoid ? { label: "Void", tone: "danger" } : isPending ? { label: "Pending", tone: "warning" } : { label: "Paid", tone: "success" },
    watermark: isVoid ? "VOID" : isPending ? "NOT PAID" : "PAID",
    meta: [["Date", fmtDate(payment.paymentDate)], ["Type", fmtLabel(payment.paymentType)], ["Method", fmtLabel(payment.paymentMethod)], ...(payment.reference ? [["Reference", payment.reference]] : [])],
    parties: [
      { heading: "Received from", name: buyer.fullName || "—", lines: [buyer.buyerNumber ? `Ref: ${buyer.buyerNumber}` : "", buyer.phone, buyer.email] },
      { heading: `Property / ${T.saleDeal}`, name: propertyName, lines: [listing.listingNumber && listing.title ? listing.listingNumber : "", deal.dealNumber ? `${T.saleDeal}: ${deal.dealNumber}` : "", listing.location ? `${listing.location}${listing.town ? `, ${listing.town}` : ""}` : ""] },
    ],
    table: {
      columns: [
        { label: "Description", value: (r) => r.label, sub: (r) => r.sub || "" },
        { label: "Amount (KES)", align: "right", value: (r) => money(r.amount) },
      ],
      rows,
    },
    totals: [
      ...(deal.agreedPrice ? [{ label: "Agreed sale price", value: kes(deal.agreedPrice) }] : []),
      { label: isVoid ? "Total received — VOIDED (Nil)" : isPending ? "Total — not yet received" : "Total received", value: kes(payment.amount), hero: true },
    ],
    amountWords: isVoid || isPending ? null : { amount: payment.amount, currency: "KES" },
    notes: isVoid || isPending
      ? [{ heading: "Not a valid receipt", text: isVoid ? "This payment has been cancelled. This receipt is not valid." : "Payment not yet confirmed. This is not a valid receipt." }]
      : [],
    signatures: [{ label: "Authorised signature", name: company?.companyName || company?.name || "" }, { label: "Received from (buyer)", name: "" }],
    stamp: true,
  });
  if (!printed) toast.error(POPUP_BLOCKED);
};

// Print a payment's receipt straight from a list, without opening this page
export const printPaymentReceiptById = async (id, { company, T, win }) => printReceipt(company, await saleApi.getPayment(id), T, win);
