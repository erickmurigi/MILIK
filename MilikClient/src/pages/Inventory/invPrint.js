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
