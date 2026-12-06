// In the licence provider (MILIK SOFTWARE LIMITED), a lead converted to a buyer in the Sales CRM is a
// customer who will be billed through Contract Management. This makes sure a Contract Management
// client exists for them — matched by email or phone, otherwise created as a "prospect" — so the
// licence contract can be raised against it straight away (System Admin → Licences).
//
// Other companies' Property Sales buyers are untouched.
import Client from "../modules/clients/models/Client.js";
import { nextClientCode } from "../modules/clients/services/clientSequenceService.js";
import { normalizePhoneForStorage } from "../utils/phone.js";
import { getLicenceProvider } from "./licenceService.js";

let providerCache = { id: null, at: 0 };
const PROVIDER_TTL_MS = 5 * 60 * 1000;
const providerId = async () => {
  if (Date.now() - providerCache.at > PROVIDER_TTL_MS) {
    const p = await getLicenceProvider();
    providerCache = { id: p ? String(p._id) : null, at: Date.now() };
  }
  return providerCache.id;
};
export const resetSalesCrmProviderCache = () => { providerCache = { id: null, at: 0 }; };

/** Returns the matched (contact details filled in) or created client, or null outside the licence provider. */
export const ensureClientForProviderBuyer = async (buyer) => {
  if (!buyer?.business) return null;
  const pid = await providerId();
  if (!pid || String(buyer.business) !== pid) return null;

  const email = String(buyer.email || "").trim().toLowerCase();
  const phone = normalizePhoneForStorage(buyer.phone || "");
  const or = [];
  if (email) or.push({ email: new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") });
  if (phone) or.push({ phone });
  if (or.length) {
    const existing = await Client.findOne({ business: pid, $or: or }).lean();
    if (existing) {
      // fill in contact details the client is missing; never overwrite what is already there
      const fill = {};
      if (email && !existing.email) fill.email = email;
      if (phone && !existing.phone) fill.phone = phone;
      if (!Object.keys(fill).length) return existing;
      await Client.updateOne({ _id: existing._id }, { $set: fill });
      return { ...existing, ...fill };
    }
  }

  const clientCode = await nextClientCode(pid);
  return Client.create({
    business: pid,
    clientCode,
    name: buyer.fullName,
    email,
    phone,
    status: "prospect",
    source: "online",
    clientType: "company",
    category: "sme",
    notes: `From Sales CRM (${buyer.buyerNumber || "buyer"}).`,
  });
};
