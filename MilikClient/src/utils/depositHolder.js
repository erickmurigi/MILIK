// Who holds a new tenant's deposit by default. Same order as the API (tenants.js / property.js):
// self-managing company or pure Letting property → landlord; otherwise the property's own setting;
// otherwise the company default from Operational Settings → Deposit Holder.
export const resolveDefaultDepositHolder = ({ selfManaging = false, property = null, companyDefault = "" } = {}) => {
  if (selfManaging) return "Landlord";
  if (String(property?.letManage || "").toLowerCase() === "letting") return "Landlord";
  const holder = property?.depositHeldBy || companyDefault;
  return String(holder || "").toLowerCase() === "landlord" ? "Landlord" : "Management Company";
};
