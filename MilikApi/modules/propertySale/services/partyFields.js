// Shared clean-up for the contact / tax / payout fields that buyers, owners and agents all carry.
// One set of rules so the three forms (and their APIs) never drift apart.
import { validateKraPin } from "../../clients/services/clientValidation.js";

const str = (v, max = 200) => String(v ?? "").trim().slice(0, max);

// { value: "" } when blank (or "-"), { value: PIN } upper-cased when valid, { error } otherwise
export const cleanKraPin = (raw) => {
  const res = validateKraPin(raw);
  if (res.error) return { error: res.error };
  return { value: res.value };
};

export const PAYEE_BANK_KEYS = ["bankName", "branchName", "accountName", "accountNumber", "mobileNumber"];
export const cleanPayeeBank = (raw) => {
  const src = raw && typeof raw === "object" ? raw : {};
  return Object.fromEntries(PAYEE_BANK_KEYS.map((k) => [k, str(src[k], 120)]));
};

export const cleanNextOfKin = (raw) => {
  const src = raw && typeof raw === "object" ? raw : {};
  return { name: str(src.name, 120), relationship: str(src.relationship, 60), phone: str(src.phone, 30) };
};

// Applies the rules above to whichever of the fields the body carries. Returns an error message or null.
export const cleanPartyFields = (out) => {
  if ("kraPin" in out) {
    const pin = cleanKraPin(out.kraPin);
    if (pin.error) return pin.error;
    out.kraPin = pin.value;
  }
  if ("payeeBank" in out) out.payeeBank = cleanPayeeBank(out.payeeBank);
  if ("nextOfKin" in out) out.nextOfKin = cleanNextOfKin(out.nextOfKin);
  if ("address" in out) out.address = str(out.address, 300);
  return null;
};
