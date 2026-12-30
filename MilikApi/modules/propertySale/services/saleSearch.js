// Search helpers for the Property Sales list endpoints. The old $text search only matched whole words, so typing
// "Kam" never found "Kamau"; these match substrings, and every word typed must be found (in any of the fields).
import { cleanTerm, phoneSearchRegex } from "../../../utils/listSearch.js";
import { escapeRegex } from "../../../utils/escapeRegex.js";

/**
 * Filter fragment for `term` over `fields` (case-insensitive substring), or null when the term is empty.
 * `phoneFields` are also matched by the last digits of a phone-like term (0712345678 finds +254 712 345 678).
 */
export const wordsSearchFilter = (term, fields, { phoneFields = [] } = {}) => {
  const clean = cleanTerm(term);
  if (!clean) return null;
  const phone = phoneFields.length ? phoneSearchRegex(clean) : null;
  if (phone) {
    const rx = new RegExp(escapeRegex(clean), "i");
    return { $or: [...fields.map((f) => ({ [f]: rx })), ...phoneFields.map((f) => ({ [f]: phone }))] };
  }
  const clauses = clean.split(/\s+/).slice(0, 6).map((word) => {
    const rx = new RegExp(escapeRegex(word), "i");
    return { $or: fields.map((f) => ({ [f]: rx })) };
  });
  return clauses.length === 1 ? clauses[0] : { $and: clauses };
};

/**
 * The words of a search box, at most 6; a phone-like term ("0712 345 678") stays one piece. Used where every word may be
 * found in a different record (a deal: one word in the buyer, another in the listing).
 */
export const searchWords = (term) => {
  const clean = cleanTerm(term);
  if (!clean) return [];
  return phoneSearchRegex(clean) ? [clean] : clean.split(/\s+/).slice(0, 6);
};

/** Adds `clause` to `filter` without clobbering an existing $and. */
export const andInto = (filter, clause) => {
  if (clause) filter.$and = [...(filter.$and || []), clause];
  return filter;
};

/**
 * Search clause for a commission list (agent commissions, their payouts, agency commissions): the term is found in
 * the commission number, the payee's name or number (partyModel: SaleAgent / SaleOwner, held in partyField) or the
 * deal number, as the search boxes promise. Ids come back as ObjectIds, so the clause works in find() and
 * aggregate() alike. null when the term is empty.
 */
export const commissionSearchClause = async (business, term, { partyModel, partyField, partyNumberField, dealModel }) => {
  const clean = cleanTerm(term);
  if (!clean) return null;
  const rx = new RegExp(escapeRegex(clean), "i");
  const [partyIds, dealIds] = await Promise.all([
    partyModel.distinct("_id", { business, ...wordsSearchFilter(clean, ["fullName", partyNumberField]) }),
    dealModel.distinct("_id", { business, dealNumber: rx }),
  ]);
  return { $or: [{ commissionNumber: rx }, { [partyField]: { $in: partyIds } }, { deal: { $in: dealIds } }] };
};
