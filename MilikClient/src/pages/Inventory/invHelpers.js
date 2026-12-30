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

// Item types: what a product is, as one choice (the server turns it into trackStock / trackBatches / serialized).
export const ITEM_TYPES = {
  stock:   { label: "Stock item", short: "Stock", hint: "Counted by quantity. Goes down with each sale, up with each delivery." },
  batch:   { label: "Stock item: batches & expiry", short: "Batch", hint: "Deliveries ask for a batch number and expiry date. The till sells the earliest expiry first." },
  serial:  { label: "Stock item: serial numbers", short: "Serial", hint: "Each unit has its own serial or IMEI, recorded when it arrives and when it is sold." },
  service: { label: "Service (no stock)", short: "Service", hint: "Delivery, labour, fees. Sold at the till but never counted." },
};
export const ITEM_TYPE_OPTIONS = Object.entries(ITEM_TYPES).map(([value, t]) => ({ value, label: t.label }));
/** A product's item type from its stock switches. */
export const itemTypeOf = (p) => (p?.trackStock === false ? "service" : p?.serialized ? "serial" : p?.trackBatches ? "batch" : "stock");
/** Serial-tracked product (a stock item with serial numbers). */
export const isSerialProduct = (p) => !!(p && p.serialized && p.trackStock !== false);
/** Serials as one short line: "S/N: A1, B2". */
export const serialsText = (list) => (Array.isArray(list) && list.length ? `S/N: ${list.join(", ")}` : "");

// VAT on a purchase-order line, the same maths as the server (purchaseOrdersController lineMoney):
// mode "exclusive" = VAT added on top, "inclusive" = VAT inside the price, "none" = no VAT.
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
// "No VAT" isn't a choice: an order with no VAT-ticked line is saved as vatMode "none".
export const PO_VAT_MODES = [
  { value: "exclusive", label: "Excl. VAT (VAT added on top)" },
  { value: "inclusive", label: "Incl. VAT (VAT inside the price)" },
];
/** A product's VAT for a new order line: ticked when the product carries VAT; the rate box starts at its rate (16% when none set). */
export const DEFAULT_VAT_RATE = 16;
export const lineVatFrom = (product) => {
  const rate = Number(product?.vatRate ?? 0);
  return { vat: rate > 0, vatRate: String(rate > 0 ? rate : DEFAULT_VAT_RATE) };
};
export const poLineMoney = (qty, price, rate, mode) => {
  const gross0 = round2(Number(qty) * Number(price));
  const rt = mode === "none" ? 0 : Math.max(0, Number(rate) || 0);
  if (!rt) return { net: gross0, vat: 0, gross: gross0 };
  if (mode === "inclusive") {
    const vat = round2(gross0 - (gross0 * 100) / (100 + rt));
    return { net: round2(gross0 - vat), vat, gross: gross0 };
  }
  const vat = round2((gross0 * rt) / 100);
  return { net: gross0, vat, gross: round2(gross0 + vat) };
};

// Extra costs on a delivery (transport, clearing, duty): how each is spread over the lines, the same
// way the server does it (services/landedCosts.js) — by value (qty × cost) or by quantity; the last
// line takes the rounding. lines: [{ qty, unitCost }] → each line's share of `amount`.
export const spreadAmount = (lines, amount, spreadBy = "value") => {
  const r2 = (n) => Math.round(Number(n) * 100) / 100;
  let w = lines.map((l) => (spreadBy === "qty" ? Number(l.qty) : Number(l.qty) * Number(l.unitCost)));
  if (!w.some((x) => x > 0)) w = lines.map((l) => Number(l.qty));
  const total = w.reduce((s, x) => s + x, 0);
  if (!(total > 0)) return lines.map(() => 0);
  let given = 0;
  return w.map((x, i) => {
    if (i === w.length - 1) return r2(Number(amount) - given);
    const s = r2((Number(amount) * x) / total);
    given = r2(given + s);
    return s;
  });
};

// Batch numbers + expiry dates (products with "Batches & expiry" on).
/** "Batch A12 · exp 31/01/2027" for a stock movement, or "" when it has no batch. */
export const batchText = (e) => (e?.batch ? `Batch ${e.batch}${e.expiryDate ? ` exp ${fmtDateShort(e.expiryDate)}` : ""}` : "");
/** One batch on hand: "A12 6 exp 31/01/2027 (Shop)". */
export const lotText = (b) =>
  `${b.batchNumber || "Unbatched"} ${fmtQty(b.qtyOnHand)}${b.expiryDate ? ` exp ${fmtDateShort(b.expiryDate)}` : ""}${b.location?.name ? ` (${b.location.name})` : ""}`;
