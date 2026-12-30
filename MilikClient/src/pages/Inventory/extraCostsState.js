// State + request body for the extra-costs editor (ExtraCosts.jsx).
// Each row: a cost type picked from Setup → Extra Cost Types (it fills spread, VAT and who charges it),
// the amount before VAT, a VAT tick + %, who charged it and their reference.
import { useState } from "react";
import { DEFAULT_VAT_RATE } from "./invHelpers";

const r2 = (n) => Math.round(Number(n) * 100) / 100;

export const emptyCost = () => ({
  costType: "", description: "", amount: "", vat: false, vatRate: String(DEFAULT_VAT_RATE), spreadBy: "value",
  payTo: "supplier", party: "", cashbookAccountId: "", reference: "",
});
/** A row filled from a cost type's usual handling (amount and reference kept). */
export const costFromType = (row, t) => ({
  ...row,
  costType: t._id, description: t.name, spreadBy: t.spreadBy || "value",
  vat: !!t.vat, vatRate: String(t.vat ? t.vatRate : DEFAULT_VAT_RATE),
  payTo: t.payTo || "supplier", party: t.payTo === "other" ? t.party?._id || t.party || "" : "", cashbookAccountId: "",
});
export const filledRows = (rows) => rows.filter((c) => c.costType || c.description.trim() || Number(c.amount) > 0);
export const costVat = (c) => (c.vat ? r2((Number(c.amount || 0) * Number(c.vatRate || 0)) / 100) : 0);
export const costTotal = (rows) => filledRows(rows).reduce((s, c) => s + Number(c.amount || 0), 0);
export const costVatTotal = (rows) => filledRows(rows).reduce((s, c) => s + costVat(c), 0);

/** Rows → the request body, or a plain message when something is missing. */
const toBody = (rows) => {
  const out = [];
  for (const c of filledRows(rows)) {
    const what = c.description.trim();
    if (!c.costType && !what) return { error: "Pick what each extra cost is for (e.g. Transport)" };
    if (!(Number(c.amount) > 0)) return { error: `Enter the amount for ${what}` };
    const rate = Number(c.vatRate);
    if (c.vat && !(c.vatRate !== "" && rate > 0 && rate <= 100)) return { error: `Enter the VAT % on ${what}, or untick VAT` };
    if (c.payTo === "other" && !c.party) return { error: `Choose who charged ${what}` };
    if (c.payTo === "paid" && !c.cashbookAccountId) return { error: `Choose the cash or bank account ${what} was paid from` };
    out.push({
      ...(c.costType ? { costType: c.costType } : {}),
      description: what, amount: Number(c.amount), vatRate: c.vat ? rate : 0, payTo: c.payTo,
      ...(c.payTo === "other" ? { party: c.party } : {}), ...(c.payTo === "paid" ? { cashbookAccountId: c.cashbookAccountId } : {}),
      reference: c.reference.trim(), spreadBy: c.spreadBy === "qty" ? "qty" : "value",
    });
  }
  return { costs: out };
};

/** State for an editor + the body to send: const ec = useExtraCostsState(); … ec.body() → { costs } | { error } */
export const useExtraCostsState = () => {
  const [rows, setRows] = useState(() => [emptyCost()]);
  return {
    rows, setRows,
    total: costTotal(rows),
    body: () => toBody(rows),
    reset: () => setRows([emptyCost()]),
  };
};
