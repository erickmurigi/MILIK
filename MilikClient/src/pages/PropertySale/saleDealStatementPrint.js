// Printing for SaleDealStatement — kept out of the page file so the page stays a pure component module.
import { saleApi } from "../../services/propertySaleApi";
import { fmtDate } from "../../utils/dates";
import { printDocument } from "../../utils/printKit";
import { toast } from "react-toastify";
import { POPUP_BLOCKED, money } from "./salePrint";

export const fmtKES  = (n) => new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", minimumFractionDigits: 2 }).format(Number(n) || 0);
export const fmtLabel = (s) => String(s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export const kes = (n) => `KES ${money(n)}`;

export const printDealStatement = (company, { deal, payments, totalPaid, balance }, T, win = null) => {
  const buyer = deal.buyer || {};
  const listing = deal.listing || {};
  const agent = deal.agent || null;
  let running = 0;
  const rows = payments.map((p) => {
    if (p.status === "paid") running += Number(p.amount || 0);
    return { ...p, cumulative: p.status === "paid" ? kes(running) : "—" };
  });
  const printed = printDocument({
    win,
    company,
    docType: `${T.saleDeal} Statement`,
    docNumber: deal.dealNumber || "",
    status: { label: deal.status || "", tone: deal.status === "closed" ? "success" : deal.status === "cancelled" ? "neutral" : "info" },
    meta: [[`${T.saleDeal} date`, fmtDate(deal.dealDate)]],
    parties: [
      { heading: T.saleBuyer, name: buyer.fullName || "—", lines: [buyer.buyerNumber ? `ID: ${buyer.buyerNumber}` : "", buyer.phone, buyer.email] },
      { heading: "Property", name: listing.title || "—", lines: [listing.listingNumber, [listing.location, listing.town].filter(Boolean).join(", "), listing.propertyType] },
    ],
    details: {
      heading: `${T.saleDeal} details`,
      rows: [[T.saleAgent, agent ? agent.fullName : `No ${T.saleAgent}`], ["Expected close", fmtDate(deal.expectedClosingDate)], ["Actual close", fmtDate(deal.actualClosingDate)]],
    },
    table: {
      columns: [
        { label: "No.", value: (p) => p.paymentNumber },
        { label: "Date", value: (p) => fmtDate(p.paymentDate) },
        { label: "Type", value: (p) => fmtLabel(p.paymentType) },
        { label: "Method", value: (p) => fmtLabel(p.paymentMethod) },
        { label: "Ref", value: (p) => p.reference || "—" },
        { label: "Status", value: (p) => String(p.status || "").toUpperCase() },
        { label: "Amount", align: "right", value: (p) => money(p.amount) },
        { label: "Cumulative", align: "right", value: (p) => p.cumulative },
      ],
      rows,
      empty: "No payments recorded.",
    },
    totals: [
      { label: "Agreed price", value: kes(deal.agreedPrice) },
      { label: "Total paid", value: kes(totalPaid), tone: "pos" },
      { label: "Outstanding balance", value: kes(balance), hero: true },
    ],
    notes: deal.notes ? [{ heading: `${T.saleDeal} notes`, text: deal.notes }] : [],
    signatures: [{ label: "Authorised signature", name: company?.companyName || company?.name || "" }],
    stamp: true,
  });
  if (!printed) toast.error(POPUP_BLOCKED);
};

// Print a deal's payment statement straight from a list, without opening this page
export const printDealStatementById = async (id, { company, T, win }) => {
  const [deal, payments] = await Promise.all([saleApi.getDeal(id), saleApi.listAllDealPayments(id)]);
  const totalPaid = (payments ?? []).filter((p) => p.status === "paid").reduce((sum, p) => sum + Number(p.amount || 0), 0);
  printDealStatement(company, { deal, payments: payments ?? [], totalPaid, balance: deal.balance ?? (Number(deal.agreedPrice || 0) - totalPaid) }, T, win);
};
