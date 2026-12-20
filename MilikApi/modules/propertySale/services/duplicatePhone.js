import SaleLead from "../models/SaleLead.js";
import SaleBuyer from "../models/SaleBuyer.js";
import { normalizePhoneForStorage } from "../../../utils/phone.js";

// Duplicate-customer check for leads and buyers typed in by hand. Both models store phones through
// normalizePhoneForStorage, so 0712 345 678, +254712345678 and 712345678 compare as the same number.

export const findPhoneDuplicate = async ({ business, phone, excludeLeadId = null, excludeBuyerId = null }) => {
  const normalized = normalizePhoneForStorage(phone);
  if (String(normalized || "").replace(/\D/g, "").length < 9) return null;
  const match = { business, phone: normalized };
  const [buyer, lead] = await Promise.all([
    SaleBuyer.findOne(excludeBuyerId ? { ...match, _id: { $ne: excludeBuyerId } } : match).select("buyerNumber fullName assignedAgent").lean(),
    SaleLead.findOne(excludeLeadId ? { ...match, _id: { $ne: excludeLeadId } } : match).select("leadNumber fullName assignedAgent").lean(),
  ]);
  if (buyer) return { kind: "buyer", id: buyer._id, number: buyer.buyerNumber, name: buyer.fullName, agent: buyer.assignedAgent || null };
  if (lead) return { kind: "lead", id: lead._id, number: lead.leadNumber, name: lead.fullName || "", agent: lead.assignedAgent || null };
  return null;
};

// A 409 the screens turn into "already exists — save anyway?". A sales agent is not told the name of
// another agent's customer.
export const duplicatePhoneResponse = (req, duplicate) => {
  const ownedByOther = req.saleAgentId && String(duplicate.agent || "") !== String(req.saleAgentId);
  const message = ownedByOther
    ? "This phone number already belongs to a customer handled by another agent."
    : `This phone number already belongs to ${duplicate.kind} ${duplicate.number}${duplicate.name ? ` (${duplicate.name})` : ""}.`;
  return {
    success: false,
    code: "DUPLICATE_PHONE",
    message,
    duplicate: ownedByOther ? { kind: duplicate.kind } : { kind: duplicate.kind, id: duplicate.id, number: duplicate.number, name: duplicate.name },
  };
};
