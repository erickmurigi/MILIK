// Shared between the Sale Agreement Template settings editor (SystemSetup/CompanySettings.jsx) and the
// actual Sale Agreement printout (pages/PropertySale/SaleDeals.jsx) — same one-document-with-a-merge-
// token design as saleOfferLetterTemplate.js, just for the Sale Agreement instead of the Offer Letter.
//
// The parties (vendor/purchaser) and signature blocks are NOT part of this body — legalDocKit.js already
// renders those structurally (its own `recipient`/letterhead/`signatures` spec fields), the same way the
// Offer Letter does. The one special token here, {paymentScheduleTable}, marks where the itemized
// purchase price + additional charges + total payable are inserted — always system-generated, never
// free text, same "Critical System Requirement" as the Offer Letter's {chargesTable}.
//
// IMPORTANT (carried into the settings UI itself, not just this comment): the default wording below is a
// starting draft adapted from this codebase's own PMS lease-agreement clause structure (services/
// leasePdfService.js) — it is NOT legal advice. A company must have its own advocate review and approve
// this template before relying on it for a real signed Sale Agreement.

export const PAYMENT_SCHEDULE_TOKEN = "{paymentScheduleTable}";

export const SALE_AGREEMENT_PLACEHOLDERS = [
  { key: "{buyerName}", desc: "Buyer's full name" },
  { key: "{companyName}", desc: "Your company name (the Vendor)" },
  { key: "{listingTitle}", desc: "Property name" },
  { key: "{unitNumber}", desc: "Unit number" },
  { key: "{propertyType}", desc: "Property type (Plot, House, Apartment…)" },
  { key: "{location}", desc: "Property location / town" },
  { key: "{today}", desc: "Today's date" },
  { key: "{dealNumber}", desc: "Deal reference (e.g. DEAL-001)" },
  { key: "{dealDate}", desc: "Date the deal was concluded" },
  { key: "{expectedClosingDate}", desc: "Expected completion / closing date" },
  { key: "{purchasePrice}", desc: "Agreed purchase price (KES, formatted)" },
  { key: "{totalPayable}", desc: "Purchase price plus all additional charges (KES, formatted)" },
  { key: PAYMENT_SCHEDULE_TOKEN, desc: "Where the itemized purchase price, charges and total payable are inserted — required somewhere in the document" },
];

export const SALE_AGREEMENT_DEFAULTS = {
  body:
    "THIS AGREEMENT is made between {companyName} (\"the Vendor\") and {buyerName} (\"the Purchaser\") " +
    "for the sale of {listingTitle} ({unitNumber}), {location} (\"the Property\"), on the terms set out below.\n\n" +
    "1. PURCHASE PRICE AND PAYMENT PLAN\n" +
    "The Purchaser agrees to pay the Vendor the total sum set out below as full consideration for the Property.\n\n" +
    `${PAYMENT_SCHEDULE_TOKEN}\n\n` +
    "2. TITLE AND TRANSFER\n" +
    "Title to the Property shall transfer to the Purchaser only upon full payment of the Purchase Price and all " +
    "other sums due under this Agreement, and upon completion of all statutory registration requirements. The " +
    "Vendor shall facilitate transfer of title within a reasonable time after these conditions are met.\n\n" +
    "3. DEFAULT AND FORFEITURE\n" +
    "Should the Purchaser default on any payment due under this Agreement and fail to remedy such default " +
    "within thirty (30) days of written notice, the Vendor may, at its discretion, treat this Agreement as " +
    "repudiated and forfeit such amounts as are permitted by law.\n\n" +
    "4. STAMP DUTY AND REGISTRATION COSTS\n" +
    "Unless otherwise agreed in writing, the Purchaser shall bear the cost of stamp duty, legal fees and " +
    "registration costs arising from the transfer of the Property.\n\n" +
    "5. GOVERNING LAW\n" +
    "This Agreement shall be governed by and construed in accordance with the laws of Kenya.",
};

export const fillSaleAgreementPlaceholders = (text, vars) =>
  String(text || "").replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : `{${k}}`));

// Splits the one-document template on the {paymentScheduleTable} marker into { before, after } — same
// fallback behavior as saleOfferLetterTemplate.js's splitOnChargesTable: a malformed template without the
// marker still prints the schedule (at the end), never silently drops it.
export const splitOnPaymentSchedule = (body) => {
  const idx = String(body || "").indexOf(PAYMENT_SCHEDULE_TOKEN);
  if (idx === -1) return { before: body || "", after: "" };
  return { before: body.slice(0, idx), after: body.slice(idx + PAYMENT_SCHEDULE_TOKEN.length) };
};
