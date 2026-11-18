// Shared between the Offer Letter Template settings editor (SystemSetup/CompanySettings.jsx) and the
// actual Offer Letter printout (pages/PropertySale/SaleOffers.jsx) — one source of truth for the default
// wording, the placeholders a company can use, and how {placeholder} tokens get filled in.
//
// The template is ONE continuous document (not separate "intro"/"closing" fields) — read top to bottom
// like a real letter, the way a contract-template tool (DocuSign, PandaDoc) shows the whole document as
// one editable canvas with merge fields inside it. The one special token, {chargesTable}, marks exactly
// where the itemized charges + total payable are inserted; everything else is plain {token} substitution
// (same convention as the module's other templates — SaleTemplates.jsx / dealsController.js's SMS/email
// templates), with unknown tokens left as literal {token} rather than silently disappearing.
//
// The charges table itself, and the total payable figure, are ALWAYS system-generated from the deal's
// actual data — never free text — so {chargesTable} is a placement marker, not a content override. This
// is the doc's own "Critical System Requirement": charges must never be combined into free-form text.

export const CHARGES_TABLE_TOKEN = "{chargesTable}";

export const OFFER_LETTER_PLACEHOLDERS = [
  { key: "{buyerName}", desc: "Buyer's full name" },
  { key: "{listingTitle}", desc: "Property name" },
  { key: "{unitNumber}", desc: "Unit number" },
  { key: "{propertyType}", desc: "Property type (Plot, House, Apartment…)" },
  { key: "{companyName}", desc: "Your company name" },
  { key: "{today}", desc: "Today's date" },
  { key: "{offerNumber}", desc: "Offer reference (e.g. OFR-001)" },
  { key: "{validUntil}", desc: "Offer validity date" },
  { key: "{purchasePrice}", desc: "Property purchase price (KES, formatted)" },
  { key: "{totalPayable}", desc: "Total amount payable, including all charges (KES, formatted)" },
  { key: CHARGES_TABLE_TOKEN, desc: "Where the itemized charges table and total payable are inserted — required somewhere in the document" },
];

export const OFFER_LETTER_DEFAULTS = {
  body:
    "Dear {buyerName},\n\n" +
    "Following your interest in {listingTitle} ({unitNumber}), {companyName} is pleased to present this Offer Letter for your review, on the terms set out below.\n\n" +
    `${CHARGES_TABLE_TOKEN}\n\n` +
    "The total amount payable, inclusive of all applicable charges, is {totalPayable}.\n\n" +
    "This document is a formal expression of interest and does not constitute a binding sale agreement until countersigned by all parties and a formal Sale Agreement is executed.\n\n" +
    "Please confirm your acceptance of this offer by signing and returning a copy of this letter.",
};

export const fillOfferLetterPlaceholders = (text, vars) =>
  String(text || "").replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : `{${k}}`));

// Splits the one-document template on the {chargesTable} marker into { before, after } — the two spots
// around the system-generated table. Falls back to putting everything "before" (table still prints,
// just at the end) if the marker is missing, so a malformed template never silently loses the charges.
export const splitOnChargesTable = (body) => {
  const idx = String(body || "").indexOf(CHARGES_TABLE_TOKEN);
  if (idx === -1) return { before: body || "", after: "" };
  return { before: body.slice(0, idx), after: body.slice(idx + CHARGES_TABLE_TOKEN.length) };
};
