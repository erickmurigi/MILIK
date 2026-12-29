// Plain helpers for the Property Sales full-page forms (kept apart from saleFormUi.jsx, which holds components).

// "KES 1,234.00" — blank / non-numbers show "-"
export const kes = (v) => {
  if (v === "" || v == null || !Number.isFinite(Number(v))) return "-";
  return `KES ${Number(v).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

// KRA PIN: a letter, 9 digits and a letter (the server checks the same rule)
export const KRA_PIN = /^[A-Z]\d{9}[A-Z]$/;
export const kraPinBad = (v) => {
  const s = String(v || "").trim().toUpperCase();
  return Boolean(s) && s !== "-" && !KRA_PIN.test(s);
};

export const dateInput = (d) => (d ? new Date(d).toISOString().split("T")[0] : "");
export const idOf = (v) => v?._id || v || "";
