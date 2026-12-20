// Prints a buyer invoice — a numbered, persisted snapshot (see MilikApi's SaleInvoice model) of a
// deal's purchase price + additional charges, each its own line. Simpler than the Offer Letter/Sale
// Agreement (no clause prose, no settings-editable template) so this uses printKit's generic
// printDocument directly, the same engine the Deal Statement already uses for its line-item table.
import { saleApi } from "../../services/propertySaleApi";
import { fmtDate } from "../../utils/dates";
import { printDocument } from "../../utils/printKit";
import { toast } from "react-toastify";
import { POPUP_BLOCKED, money } from "./salePrint";
import { INVOICE_STATUS } from "./saleInvoiceStatus";

const kes = (n) => `KES ${money(n)}`;

export const printInvoice = (company, invoice, T, win = null) => {
  const deal = invoice.deal || {};
  const buyer = deal.buyer || {};
  const listing = deal.listing || {};
  const status = INVOICE_STATUS[invoice.paymentStatus] || { label: "Issued", tone: "info" };
  const printed = printDocument({
    win,
    company,
    docType: "Invoice",
    docNumber: invoice.invoiceNumber || "",
    status: { label: status.label, tone: status.tone },
    watermark: invoice.paymentStatus === "void" ? "VOID" : invoice.paymentStatus === "paid" ? "PAID" : undefined,
    meta: [
      ["Date", fmtDate(invoice.issueDate || invoice.createdAt)],
      ...(invoice.dueDate ? [["Due Date", fmtDate(invoice.dueDate)]] : []),
      [`${T.saleDeal} No.`, deal.dealNumber || ""],
    ],
    parties: [
      { heading: "Billed to", name: buyer.fullName || "—", lines: [buyer.buyerNumber ? `Ref: ${buyer.buyerNumber}` : "", buyer.phone, buyer.email] },
      { heading: "Property", name: listing.title || listing.listingNumber || "—", lines: [listing.listingNumber && listing.title ? listing.listingNumber : "", [listing.location, listing.town].filter(Boolean).join(", ")] },
    ],
    table: {
      columns: [
        { label: "Description", value: (l) => l.label },
        { label: "Amount (KES)", align: "right", value: (l) => money(l.amount) },
      ],
      rows: invoice.lines || [],
    },
    totals: invoice.paidAmount > 0 && invoice.paymentStatus !== "void"
      ? [
          { label: "Invoice Total", value: kes(invoice.totalAmount) },
          { label: "Paid to Date", value: kes(invoice.paidAmount) },
          { label: "Balance Due", value: kes(invoice.balance), hero: true },
        ]
      : [{ label: "Total Payable", value: kes(invoice.totalAmount), hero: true }],
    amountWords: { amount: invoice.totalAmount, currency: "KES" },
    signatures: [{ label: "Authorised signature", name: company?.companyName || company?.name || "" }],
    stamp: true,
  });
  if (!printed) toast.error(POPUP_BLOCKED);
};

// Print straight from an id, without the caller needing to fetch the invoice first — same convention
// as printPaymentReceiptById/printDealStatementById in this module.
export const printInvoiceById = async (id, { company, T, win }) => printInvoice(company, await saleApi.getInvoice(id), T, win);
