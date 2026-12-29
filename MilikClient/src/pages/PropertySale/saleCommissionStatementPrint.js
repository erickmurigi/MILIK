// Printing for SaleCommissionStatement — kept out of the page file so the page stays a pure component module.
import { saleApi } from "../../services/propertySaleApi";
import { fmtDate } from "../../utils/dates";
import { printDocument } from "../../utils/printKit";
import { toast } from "react-toastify";
import { POPUP_BLOCKED, money } from "./salePrint";

export const fmtKES  = (n) => new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", minimumFractionDigits: 2 }).format(Number(n) || 0);
export const fmtLabel = (s) => String(s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export const PRINT_STYLES = `
  @page { size: A4; margin: 18mm 16mm; }
  @media print {
    html, body { height: auto !important; overflow: visible !important; }
    body > * { visibility: hidden !important; }
    #sale-print-root, #sale-print-root * { visibility: visible !important; }
    #sale-print-toolbar { display: none !important; }
    #sale-print-root { position: fixed !important; inset: 0 !important; background: white !important; }
  }
`;

export const kes = (n) => `KES ${money(n)}`;
// Where an agent's commission is paid: "Bank Branch · Account name · 0123 · M-Pesa 07.." ("" when none saved)
export const agentPayTo = (agent) => {
  const pb = agent?.payeeBank || {};
  return [[pb.bankName, pb.branchName].filter(Boolean).join(" "), pb.accountName, pb.accountNumber, pb.mobileNumber && `M-Pesa ${pb.mobileNumber}`].filter(Boolean).join(" · ");
};
export const COMM_TONE = { paid: "success", pending: "warning", approved: "info", cancelled: "neutral", reversed: "danger" };

export const printCommissionStatement = (company, comm, T, win = null) => {
  const agent = comm.agent || {};
  const deal = comm.deal || {};
  const listing = comm.listing || {};
  const buyer = comm.buyer || {};
  const grossAmt = Number(comm.commissionAmount) || 0;
  const whtAmt = Number(comm.whtAmount) || 0;
  const whtRate = Number(comm.whtRate) || 0;
  const netAmt = comm.netAmount != null ? Number(comm.netAmount) || 0 : grossAmt - whtAmt;
  const payLabel = comm.status === "paid" ? "paid" : "due";
  const printed = printDocument({
    win,
    company,
    docType: "Commission Statement",
    docNumber: comm.commissionNumber || "",
    status: { label: comm.status || "", tone: COMM_TONE[comm.status] || "neutral" },
    meta: comm.status === "paid" && comm.payoutDate ? [["Paid on", fmtDate(comm.payoutDate)]] : [],
    parties: [
      { heading: T.saleAgent, name: agent.fullName || "—", lines: [agent.agentNumber ? `ID: ${agent.agentNumber}` : "", agent.phone, agent.kraPin ? `KRA PIN: ${agent.kraPin}` : "", agentPayTo(agent) ? `Pay to: ${agentPayTo(agent)}` : ""] },
      { heading: `Property / ${T.saleDeal}`, name: (typeof listing === "object" ? listing.title || listing.listingNumber : listing) || "—", lines: [deal.dealNumber ? `${T.saleDeal}: ${deal.dealNumber}` : "", buyer.fullName ? `${T.saleBuyer}: ${buyer.fullName}` : ""] },
    ],
    details: {
      heading: "Commission basis",
      rows: [["Sale amount", kes(comm.saleAmount)], ["Commission type", fmtLabel(comm.commissionType)], ["Rate / basis", comm.commissionType === "percentage" ? `${comm.commissionRate}%${comm.commissionBase != null ? ` of deposit ${kes(comm.commissionBase)}` : ""}` : kes(comm.commissionRate)]],
    },
    totals: [
      { label: "Gross commission", value: kes(grossAmt) },
      { label: `Less: WHT${whtRate > 0 ? ` (${whtRate}%)` : ""}`, value: whtAmt > 0 ? `- ${kes(whtAmt)}` : kes(0), tone: whtAmt > 0 ? "neg" : "" },
      { label: `Net commission ${payLabel}`, value: kes(netAmt), hero: true },
    ],
    amountWords: { amount: netAmt, currency: "KES" },
    notes: [
      ...(comm.status === "paid" ? [{ heading: "Payout details", items: [`Date: ${fmtDate(comm.payoutDate)}`, `Method: ${fmtLabel(comm.payoutMethod)}`, ...(comm.payoutReference ? [`Reference: ${comm.payoutReference}`] : [])] }] : []),
      ...(comm.notes ? [{ heading: "Notes", text: comm.notes }] : []),
    ],
    signatures: [{ label: "Authorised signature", name: company?.companyName || company?.name || "" }, { label: `${T.saleAgent} acknowledgement`, name: agent.fullName || "" }],
    stamp: true,
  });
  if (!printed) toast.error(POPUP_BLOCKED);
};

// Print a commission statement straight from a list, without opening this page
export const printCommissionStatementById = async (id, { company, T, win }) => printCommissionStatement(company, await saleApi.getCommission(id), T, win);
