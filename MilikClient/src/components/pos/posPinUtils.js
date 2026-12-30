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
};

/** Plain message for a new-PIN pair the server would refuse anyway (it also checks for easy PINs), or "". */
export const pinFieldsError = ({ pin, confirm }, length = null) => {
  if (!/^\d{4,6}$/.test(pin || "")) return "A PIN is 4 to 6 digits";
  if (length && String(pin).length !== Number(length)) return `A PIN is ${length} digits`;
  if (pin !== confirm) return "The two PINs don't match";
  return "";
};
