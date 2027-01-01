// Shared bits for the till PIN components (kept apart so the component files only export components).

/** Plain message from a failed PIN request. */
export const pinErrorMessage = (err) =>
  err?.response?.data?.message || err?.message || "Something went wrong, try again";

/** The server's approval actions (APPROVAL_ACTIONS in MilikApi/modules/inventory/services/posPins.js). */
export const APPROVAL_LABELS = {
  override: "Price change",
  void: "Void sale",
  refund: "Refund",
  cashout: "Cash out",
  credit: "Credit sale",
  creditLimit: "Going over the credit limit",
  cashDiff: "Closing with a cash difference",
};

// Why a till count is off (MilikApi services/tillShortages.js VARIANCE_REASONS); "Cash missing" only when short.
export const CASH_DIFF_REASONS = [
  { value: "miscount", label: "Counting mistake" },
  { value: "wrong_change", label: "Wrong change given" },
  { value: "unrecorded_movement", label: "Cash in / out not recorded" },
  { value: "missing_cash", label: "Cash missing", shortOnly: true },
  { value: "other", label: "Other" },
];
export const cashDiffReasonLabel = (code) => CASH_DIFF_REASONS.find((r) => r.value === code)?.label || "";

/** Plain message for a new-PIN pair the server would refuse anyway (it also checks for easy PINs), or "". */
export const pinFieldsError = ({ pin, confirm }, length = null) => {
  if (!/^\d{4,6}$/.test(pin || "")) return "A PIN is 4 to 6 digits";
  if (length && String(pin).length !== Number(length)) return `A PIN is ${length} digits`;
  if (pin !== confirm) return "The two PINs don't match";
  return "";
};

// Credit customers: the same phone, however it was typed (matches MilikApi services/posCredit.js normalizePhone)
export const normalizePhone = (phone) => {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.startsWith("254") && d.length === 12) d = `0${d.slice(3)}`;
  else if (d.length === 9 && /^[17]/.test(d)) d = `0${d}`;
  return d.length >= 9 ? d : "";
};
