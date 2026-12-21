// How each Property Sales record shows in a picker, plus the API calls behind it. One place, so every
// dropdown, print header and export names a sale / unit / buyer / lead the same way.
import { saleApi } from "../../services/propertySaleApi";

export const saleDealLabel = (d) => (d ? [
  d.dealNumber,
  d.listing?.title || d.listing?.listingNumber,
  d.buyer?.fullName,
].filter(Boolean).join(" — ") : "");

const idOf = (x) => x?._id ?? x ?? null;

export const SALE_RECORD_KINDS = {
  deal: {
    list: saleApi.listDeals, get: saleApi.getDeal, noun: "sale",
    option: (d) => ({ value: d._id, label: saleDealLabel(d) }),
  },
  listing: {
    list: saleApi.listListings, get: saleApi.getListing, noun: "unit",
    // agent / advocate = the unit's effective ones (its own, else its project's); askingPrice prefills prices
    option: (l) => ({
      value: l._id, label: [l.listingNumber, l.title].filter(Boolean).join(" — "),
      agent: idOf(l.effectiveAgent) ?? idOf(l.assignedAgent),
      advocate: idOf(l.effectiveAdvocate),
      project: idOf(l.project),
      askingPrice: l.askingPrice ?? null,
      size: l.grossArea ?? l.size ?? null,
      monthlyServiceCharge: l.monthlyServiceCharge ?? null,
    }),
  },
  buyer: {
    list: saleApi.listBuyers, get: saleApi.getBuyer, noun: "buyer",
    option: (b) => ({ value: b._id, label: `${b.fullName}${b.buyerNumber ? ` (${b.buyerNumber})` : ""}` }),
  },
  lead: {
    list: saleApi.listLeads, get: saleApi.getLead, noun: "lead",
    option: (l) => ({ value: l._id, label: `${l.fullName}${l.leadNumber ? ` (${l.leadNumber})` : ""}` }),
  },
};

// The option for one record id (print/export headers, edit forms); "" / null when it can't be read
export const fetchSaleRecordOption = async (kind, id) => {
  if (!id) return null;
  try { return SALE_RECORD_KINDS[kind].option(await SALE_RECORD_KINDS[kind].get(id)); } catch { return null; }
};
export const fetchSaleRecordLabel = async (kind, id) => (await fetchSaleRecordOption(kind, id))?.label || "";
