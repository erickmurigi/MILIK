// Inventory & POS in-house printouts (shift report, lists) through the shared print kit — same design
// as every Milik printout. Documents that go out (purchase order, transfer note) are server PDFs:
// see MilikApi/modules/inventory/controllers/pdfController.js and the shared PdfPreviewModal.
import { toast } from "react-toastify";
import { printTabularList } from "../../utils/printKit";
import { toPage } from "../../services/inventoryApi";
import { fmtAmt, personName, payLabel, fmtDateShort, fmtTime } from "./invHelpers";

const kes = (n) => `KES ${fmtAmt(n)}`;
// Shift report (Z-read once closed, X-read while open)
export const printSessionReport = (s, xr, company) => {
  const sm = xr?.summary || {};
  const closed = s.status === "closed";
  const movementsSection = xr?.movements?.length ? [{
    heading: "Cash in / out",
    columns: [
      { label: "Time", value: (m) => `${fmtDateShort(m.createdAt)} ${fmtTime(m.createdAt)}` },
      { label: "Type", value: (m) => (m.type === "cash_out" ? "Cash out" : m.type === "cash_in" ? "Cash in" : String(m.type || "").replace(/_/g, " ")) },
      { label: "Reason", value: (m) => m.reason || "-" },
      { label: "KES", align: "right", bold: true, value: (m) => `${m.type === "cash_out" ? "-" : ""}${fmtAmt(m.amount)}`, tone: (m) => (m.type === "cash_out" ? "neg" : "") },
    ],
    rows: xr.movements,
  }] : [];
  // Blind close (cashier, shift still open): counts only — no money totals to "make the count fit".
  if (sm.blind) {
    return printTabularList({
      title: `X-Read — ${s.sessionNumber}`,
      subtitle: [s.till?.name, s.location?.name, personName(s.openedBy)].filter(Boolean).join(" · "),
      kicker: "Point of Sale",
      company,
      orientation: "portrait",
      filters: [["Opened", `${fmtDateShort(s.openedAt)} ${fmtTime(s.openedAt)}`]],
      summaryItems: [["Sales", String(sm.salesCount || 0)], ["Returns", String(sm.refundCount || 0)], ["Voids", String(sm.voidCount || 0)]],
      sections: movementsSection,
      notes: ["Blind close is on: takings and the expected cash are shown once the drawer has been counted at close."],
      signatures: [{ label: "Cashier", name: personName(s.openedBy) }],
    });
  }
  const methods = [["cash", sm.cashSales], ["mpesa", sm.mpesaSales], ["card", sm.cardSales], ["credit", sm.creditSales], ...Object.entries(sm.otherSales || {})].filter(([, v]) => Number(v) > 0);
  return printTabularList({
    title: `${closed ? "Z-Read" : "X-Read"} — ${s.sessionNumber}`,
    subtitle: [s.till?.name, s.location?.name, personName(s.openedBy)].filter(Boolean).join(" · "),
    kicker: "Point of Sale",
    company,
    orientation: "portrait",
    filters: [["Opened", `${fmtDateShort(s.openedAt)} ${fmtTime(s.openedAt)}`], ["Closed", s.closedAt ? `${fmtDateShort(s.closedAt)} ${fmtTime(s.closedAt)}` : "Still open"]],
    summaryItems: [
      ["Takings", kes(sm.totalSales)], ["Sales", String(sm.salesCount || 0)], ["Voids", String(sm.voidCount || 0)],
      ...(sm.totalRefunds > 0 ? [["Refunds", kes(sm.totalRefunds), "neg"], ["Net takings", kes(sm.netSales)]] : []),
      ...(closed ? [["Till difference", kes(sm.cashVariance), Number(sm.cashVariance) < 0 ? "neg" : ""]] : [["Expected cash", kes(sm.expectedCash)]]),
    ],
    sections: [
      {
        heading: "Cash drawer", half: true,
        columns: [{ label: "Item", key: "label" }, { label: "KES", align: "right", key: "value", bold: true }],
        rows: [
          { label: "Opening float", value: fmtAmt(sm.openingFloat) },
          { label: "Cash sales", value: fmtAmt(sm.cashSales) },
          ...(sm.totalCashIn > 0 ? [{ label: "Cash in", value: fmtAmt(sm.totalCashIn) }] : []),
          ...(sm.cashRefunds > 0 ? [{ label: "Cash refunds", value: `-${fmtAmt(sm.cashRefunds)}` }] : []),
          ...(sm.totalCashOut > 0 ? [{ label: "Cash out", value: `-${fmtAmt(sm.totalCashOut)}` }] : []),
          { __subtotal: ["Expected cash", fmtAmt(sm.expectedCash)] },
          ...(closed ? [{ label: "Counted", value: fmtAmt(sm.countedCash) }, { __subtotal: ["Difference", fmtAmt(sm.cashVariance)] }] : []),
        ],
      },
      {
        heading: "Takings by method", half: true,
        columns: [{ label: "Method", key: "label" }, { label: "KES", align: "right", key: "value", bold: true }],
        rows: [...methods.map(([m, v]) => ({ label: payLabel(m), value: fmtAmt(v) })), { __subtotal: ["Total", fmtAmt(sm.totalSales)] }],
      },
      ...(sm.totalRefunds > 0 ? [{
        heading: `Refunds (${sm.refundCount || 0})`, half: true,
        columns: [{ label: "Paid back by", key: "label" }, { label: "KES", align: "right", key: "value", bold: true }],
        rows: [
          ...Object.entries(sm.refundsByMethod || {}).filter(([, v]) => Number(v) > 0).map(([m, v]) => ({ label: payLabel(m), value: fmtAmt(v) })),
          { __subtotal: ["Total refunded", fmtAmt(sm.totalRefunds)] },
        ],
      }] : []),
      ...((sm.byCashier || []).length > 1 ? [{
        heading: "By cashier",
        columns: [
          { label: "Cashier", key: "name" },
          { label: "Sales", align: "right", value: (r) => String(r.salesCount || 0) },
          { label: "Cash KES", align: "right", value: (r) => fmtAmt(r.cashSales) },
          { label: "Takings KES", align: "right", bold: true, value: (r) => fmtAmt(r.totalSales) },
          { label: "Voids", align: "right", value: (r) => String(r.voidCount || 0) },
        ],
        rows: sm.byCashier,
      }] : []),
      ...movementsSection,
    ],
    signatures: [{ label: "Cashier", name: personName(s.openedBy) }, { label: "Supervisor" }],
  });
};

// Generic inventory list printout (stock list, valuation, low stock, sales, movements…)
export const printInvList = (spec) => printTabularList({ kicker: "Inventory", orientation: "landscape", ...spec });

// Every row of a server-paged list for the current filters (up to 1,000), for printing.
export const PRINT_LIMIT = 1000;
export const fetchAllForPrint = async (fetcher, params) => {
  // eslint-disable-next-line no-unused-vars
  const { business, page, limit, ...p } = params || {};
  try {
    const pg = toPage(await fetcher({ ...p, page: 1, limit: PRINT_LIMIT }));
    if (pg.total > PRINT_LIMIT) toast.info(`Printing the first ${PRINT_LIMIT} of ${pg.total}. Narrow the filters to print the rest.`);
    return pg;
  } catch {
    toast.error("Could not load the list to print");
    return null;
  }
};

// ── Stock take ──────────────────────────────────────────────────────────────────────────────
const takeFilters = (t) => [
  ["Location", t.location?.name || ""],
  ["Category", t.category?.name || "All categories"],
  ["Started", t.startedAt ? `${fmtDateShort(t.startedAt)} ${fmtTime(t.startedAt)}` : ""],
];
const qtyUom = (q, l) => `${Number(q || 0).toLocaleString("en-KE", { maximumFractionDigits: 3 })} ${l.unitOfMeasure || ""}`.trim();

// Count sheet: what the counters carry round the shelves — blank Counted column, signatures.
// `blind` leaves the expected quantity off so the count isn't biased towards it.
export const printStockTakeSheet = (t, company, { blind = false } = {}) => printTabularList({
  title: `Count Sheet — ${t.takeNumber}`,
  subtitle: [t.location?.name, t.category?.name].filter(Boolean).join(" · "),
  kicker: "Stock Take",
  company,
  orientation: "portrait",
  noun: ["product", "products"],
  filters: takeFilters(t),
  columns: [
    { label: "#", narrow: true, value: (_r, i) => String(i + 1) },
    { label: "Product", value: (l) => l.productName || "-" },
    { label: "SKU", value: (l) => l.sku || "" },
    ...(blind ? [] : [{ label: "Expected", align: "right", value: (l) => qtyUom(l.currentQty ?? l.expectedQty, l) }]),
    { label: "Counted", align: "right", width: "16%", value: () => "" },
    { label: "Notes", width: "22%", value: () => "" },
  ],
  rows: t.lines || [],
  signatures: [{ label: "Counted by" }, { label: "Checked by" }],
});

// Variance report: what posting moved (posted takes), or what it would move now (counting takes).
export const printStockTakeVariance = (t, company) => {
  const posted = t.status === "posted";
  const rows = (t.lines || []).map((l) => {
    const expected = posted ? l.expectedAtPost : (l.currentQty ?? l.expectedQty);
    const counted = l.countedQty;
    const variance = posted ? l.variance : (counted === null || counted === undefined ? null : Number(counted) - Number(expected || 0));
    const value = posted ? l.varianceValue : (variance === null ? null : variance * Number(l.unitCost || 0));
    return { ...l, expected, variance, value };
  }).filter((r) => r.variance !== null && r.variance !== undefined && Number(r.variance) !== 0);
  const plus = rows.filter((r) => r.variance > 0);
  const minus = rows.filter((r) => r.variance < 0);
  const sum = (list, k) => list.reduce((s, r) => s + Number(r[k] || 0), 0);
  return printTabularList({
    title: `Stock Take Variance — ${t.takeNumber}`,
    subtitle: [t.location?.name, t.category?.name].filter(Boolean).join(" · "),
    kicker: "Stock Take",
    company,
    orientation: "portrait",
    noun: ["line", "lines"],
    filters: [...takeFilters(t), ["Status", posted ? `Posted ${fmtDateShort(t.postedAt)}` : "Still counting (not posted)"]],
    summaryItems: [
      ["Lines counted", `${t.countedCount ?? (t.lines || []).filter((l) => l.countedQty !== null && l.countedQty !== undefined).length} of ${(t.lines || []).length}`],
      ["Lines changed", String(rows.length)],
      ["Found", `${kes(sum(plus, "value"))}`],
      ["Missing", `${kes(Math.abs(sum(minus, "value")))}`, minus.length ? "neg" : ""],
      ["Net", kes(sum(rows, "value")), sum(rows, "value") < 0 ? "neg" : ""],
    ],
    columns: [
      { label: "Product", value: (r) => r.productName || "-" },
      { label: "SKU", value: (r) => r.sku || "" },
      { label: "Expected", align: "right", value: (r) => qtyUom(r.expected, r) },
      { label: "Counted", align: "right", value: (r) => qtyUom(r.countedQty, r) },
      { label: "Variance", align: "right", bold: true, value: (r) => `${r.variance > 0 ? "+" : ""}${qtyUom(r.variance, r)}` },
      { label: "Avg cost", align: "right", value: (r) => fmtAmt(r.unitCost) },
      { label: "Value (KES)", align: "right", bold: true, value: (r) => fmtAmt(r.value), sum: (r) => Number(r.value || 0), format: fmtAmt },
    ],
    rows,
    notes: posted ? [] : ["Not posted yet: figures are against stock on hand right now and will change if stock moves before posting."],
    signatures: [{ label: "Counted by" }, { label: "Checked by" }, { label: "Approved by", name: posted && personName(t.postedBy) !== "-" ? personName(t.postedBy) : "" }],
  });
};
