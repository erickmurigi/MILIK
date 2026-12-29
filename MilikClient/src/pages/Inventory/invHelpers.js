// Non-component helpers shared by the Inventory & POS pages.

export const apiError = (err, fallback) => err?.response?.data?.message || fallback;

/** The business id every inventory list is keyed by (same one the API uses). */
export const activeBusinessId = (currentCompany) =>
  localStorage.getItem("milik_active_company_id") || currentCompany?._id || "";

/** Simple client-side paging for small setup lists already loaded in full. */
export const pageSlice = (rows, page, pageSize) => {
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const p = Math.min(Math.max(1, page), pages);
  return { pageRows: rows.slice((p - 1) * pageSize, p * pageSize), pages, page: p };
};

const _num2 = new Intl.NumberFormat("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Plain 2dp amount (27,000.00) for table cells and "KES …" chips — formatMoney adds its own "Ksh". */
export const fmtAmt = (v) => _num2.format(Number(v || 0));
/** Quantities: up to 3 decimals, no padding. */
export const fmtQty = (n) => Number(n || 0).toLocaleString("en-KE", { maximumFractionDigits: 3 });

/** A user's display name from a populated user (otherNames + surname, else name / username). */
export const personName = (u) =>
  (u && ([u.otherNames, u.surname].filter(Boolean).join(" ") || u.name || u.username)) || "-";

export const PAY_METHOD_LABELS = { cash: "Cash", mpesa: "M-Pesa", card: "Card", credit: "Credit", bank: "Bank" };
export const payLabel = (m) => PAY_METHOD_LABELS[m] || (m ? m.charAt(0).toUpperCase() + m.slice(1) : "-");

export const fmtDateShort = (d) => (d ? new Date(d).toLocaleDateString("en-GB") : "-");
export const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "");
