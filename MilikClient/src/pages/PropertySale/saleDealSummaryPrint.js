// Printing for SaleDealSummary — kept out of the page file so the page stays a pure component module.
import { saleApi } from "../../services/propertySaleApi";
import { fmtDate } from "../../utils/dates";
import { printDocument } from "../../utils/printKit";
import { toast } from "react-toastify";
import { POPUP_BLOCKED, money } from "./salePrint";

export const fmtKES  = (n) => new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", minimumFractionDigits: 2 }).format(Number(n) || 0);
export const fmtLabel = (s) => String(s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export const kes = (n) => `KES ${money(n)}`;

export const printDealSummary = (company, { deal, payments, totalPaid, balance }, T, win = null) => {
  const buyer = deal.buyer || {};
  const listing = deal.listing || {};
  const agent = deal.agent || null;
  const co = company || {};
  const coName = co.companyName || co.name || "MILIK";
  const printed = printDocument({
    win,
    company,
    docType: "Sale Agreement Summary",
    docNumber: deal.dealNumber || "",
    meta: [[`${T.saleDeal} date`, fmtDate(deal.dealDate)], ["Expected closing", fmtDate(deal.expectedClosingDate)]],
    parties: [
      { heading: "Vendor / Seller", name: coName, lines: [co.address || co.postalAddress, co.phone || co.phoneNumber] },
      { heading: `Purchaser / ${T.saleBuyer}`, name: buyer.fullName || "—", lines: [buyer.idNumber ? `ID/Passport: ${buyer.idNumber}` : "", buyer.kraPin ? `KRA PIN: ${buyer.kraPin}` : "", buyer.phone, buyer.email, buyer.address] },
    ],
    details: {
      heading: "Property details",
      rows: [
        [`${T.saleListing} No.`, listing.listingNumber || "—"], ["Title", listing.title || "—"], ["Property type", fmtLabel(listing.propertyType || "—")],
        ["Location", [listing.location, listing.town].filter(Boolean).join(", ") || "—"], ["Asking price", kes(listing.askingPrice)],
        ...(agent ? [[`Facilitating ${T.saleAgent}`, `${agent.fullName}${agent.agentNumber ? ` (${agent.agentNumber})` : ""}`]] : []),
      ],
    },
    totals: [
      { label: "Agreed purchase price", value: kes(deal.agreedPrice), strong: true },
      { label: `Amount paid to date (${payments.length} payment${payments.length !== 1 ? "s" : ""})`, value: kes(totalPaid), tone: "pos" },
      { label: "Outstanding balance", value: kes(balance), hero: true },
    ],
    notes: deal.notes ? [{ heading: "Special conditions / notes", text: deal.notes }] : [],
    signatures: [{ label: "Vendor signature", name: "" }, { label: "Purchaser signature", name: "" }],
    footerNote: "Summary cover sheet for the property sale agreement",
  });
  if (!printed) toast.error(POPUP_BLOCKED);
};

// Print a deal's agreement summary straight from a list, without opening this page
export const printDealSummaryById = async (id, { company, T, win }) => {
  const [deal, all] = await Promise.all([saleApi.getDeal(id), saleApi.listAllDealPayments(id)]);
  const totalPaid = (all ?? []).filter((p) => p.status === "paid").reduce((sum, p) => sum + Number(p.amount || 0), 0);
  printDealSummary(company, { deal, payments: (all ?? []).filter((p) => p.status === "paid"), totalPaid, balance: deal.balance ?? (Number(deal.agreedPrice || 0) - totalPaid) }, T, win);
};
