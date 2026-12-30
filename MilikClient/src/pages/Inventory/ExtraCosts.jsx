// Extra costs on a delivery ("landed costs": transport, clearing, duty, loading). The editor is used
// on Receive goods and for a bill that comes later; the list shows a delivery's costs with Remove.
// Each row is picked from Setup → Extra Cost Types, which fills in how it's spread, its VAT and who charges it.
// The server spreads each cost over the delivery's lines into the stock's cost (services/landedCosts.js).
import React, { useMemo, useState } from "react";
import { FaPlus, FaTimes } from "react-icons/fa";
import { toast } from "react-toastify";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import Modal from "../../components/common/Modal";
import { useConfirm } from "../../context/ConfirmContext";
import { inventoryApi } from "../../services/inventoryApi";
import { Section, Pill, tableInputClass, actionBtnDanger, footerBtn, footerPrimary } from "./invUi";
import { apiError, fmtAmt, fmtQty, spreadAmount } from "./invHelpers";
import { useSuppliers, useCashbookOptions, useCostTypes } from "./invStockPickers";
import { useInvQuickCreate } from "./invQuickCreate";
import { emptyCost, costFromType, filledRows, costTotal, costVat, costVatTotal, useExtraCostsState } from "./extraCostsState";

const HINT = "Added to the cost of the stock, not to expenses. VAT you can claim back is kept out of the cost.";
const PAY_OPTIONS = [
  { value: "supplier", label: "This supplier" },
  { value: "other", label: "Another supplier" },
  { value: "paid", label: "Paid now" },
];
const SPREAD_OPTIONS = [
  { value: "value", label: "By value" },
  { value: "qty", label: "By quantity" },
];
/** The per-line effect: goods cost per unit, its share of the extra costs, the new unit cost. */
const Preview = ({ lines, rows }) => {
  // each cost spreads by its own rule; a line's share is the sum
  const { shares, any } = useMemo(() => {
    const filled = filledRows(rows).filter((c) => Number(c.amount) > 0);
    return {
      any: filled.length > 0,
      shares: filled.reduce((acc, c) => spreadAmount(lines, Number(c.amount), c.spreadBy).map((x, i) => acc[i] + x), lines.map(() => 0)),
    };
  }, [lines, rows]);
  if (!any || !lines.length) return null;
  return (
    <table className="w-full table-fixed text-xs">
      <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
        <tr className="border-t border-slate-200">
          <th className="px-2 py-1 text-left">Product</th>
          <th className="w-20 px-2 py-1 text-right">Qty</th>
          <th className="w-28 px-2 py-1 text-right">Goods cost</th>
          <th className="w-28 px-2 py-1 text-right">Share</th>
          <th className="w-28 px-2 py-1 text-right">+ per unit</th>
          <th className="w-28 px-2 py-1 text-right">New unit cost</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => {
          const per = Number(l.qty) > 0 ? shares[i] / Number(l.qty) : 0;
          return (
            <tr key={l.key ?? i} className="border-t border-slate-100">
              <td className="truncate px-2 py-1 font-semibold text-slate-900">{l.name}</td>
              <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtQty(l.qty)}</td>
              <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtAmt(l.unitCost)}</td>
              <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtAmt(shares[i])}</td>
              <td className="px-2 py-1 text-right tabular-nums text-slate-700">{fmtAmt(per)}</td>
              <td className="px-2 py-1 text-right font-bold tabular-nums text-slate-900">{fmtAmt(Number(l.unitCost) + per)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
};

/**
 * Editor rows: Cost (type) · Spread · Amount excl. VAT · VAT (tick + %) · Charged by (+ supplier / account) · Their ref.
 * lines: [{ key, name, qty, unitCost }] — what the costs spread over, for the preview.
 */
export const ExtraCostsEditor = ({ rows, onChange, lines, supplierName }) => {
  const supplierOptions = useSuppliers();
  const cashbookOptions = useCashbookOptions();
  const costTypes = useCostTypes();
  const quick = useInvQuickCreate();
  const typeById = useMemo(() => new Map(costTypes.map((t) => [t._id, t])), [costTypes]);
  // active types, plus any inactive one a row already uses
  const typeOptions = useMemo(() => {
    const used = new Set(rows.map((c) => c.costType).filter(Boolean));
    return costTypes.filter((t) => t.active !== false || used.has(t._id)).map((t) => ({ value: t._id, label: t.name }));
  }, [costTypes, rows]);
  const setRow = (i, patch) => onChange(rows.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const pickType = (i, t) => onChange(rows.map((c, j) => (j === i ? (t ? costFromType(c, t) : { ...c, costType: "", description: "" }) : c)));
  const payOptions = useMemo(() => PAY_OPTIONS.map((o) => (o.value === "supplier" && supplierName ? { ...o, label: `This supplier (${supplierName})` } : o)), [supplierName]);
  const total = costTotal(rows);
  const vat = costVatTotal(rows);

  return (
    <Section title="Extra costs (transport, clearing, duty…)" bodyClass="p-0">
      <table className="w-full table-fixed text-xs">
        <thead className="bg-white text-[10px] font-black uppercase tracking-wide text-slate-500">
          <tr className="border-b border-slate-200">
            <th className="px-2 py-1.5 text-left">Cost</th>
            <th className="w-[7.5rem] px-2 py-1.5 text-left" title="How this cost is shared out across the items">Spread</th>
            <th className="w-28 px-2 py-1.5 text-right">Amount excl. VAT</th>
            <th className="w-28 px-2 py-1.5 text-left" title="Tick when VAT is charged on this cost; it's claimed back, so kept out of the stock's cost">VAT</th>
            <th className="w-[27%] px-2 py-1.5 text-left">Charged by</th>
            <th className="w-24 px-2 py-1.5 text-left">Their ref</th>
            <th className="w-9" />
          </tr>
        </thead>
        <tbody>
          {rows.map((c, i) => (
            <tr key={i} className="border-b border-slate-100">
              <td className="px-2 py-1">
                <AppSelect value={c.costType} onChange={(v) => pickType(i, v ? typeById.get(v) : null)} options={typeOptions}
                  placeholder={c.description && !c.costType ? c.description : "Pick a cost…"} searchable size="sm"
                  createLabel="Add new cost type" onCreate={() => quick.open("costType", { onCreated: (t) => pickType(i, t) })} />
              </td>
              <td className="px-2 py-1">
                <AppSelect value={c.spreadBy} onChange={(v) => setRow(i, { spreadBy: v || "value" })} options={SPREAD_OPTIONS} size="sm" />
              </td>
              <td className="px-2 py-1">
                <CurrencyInput prefix={null} value={c.amount} onChange={(e) => setRow(i, { amount: e.target.value })} inputClassName={`${tableInputClass} text-right tabular-nums`} />
              </td>
              <td className="px-2 py-1">
                <div className="flex h-7 items-center gap-1.5" title={c.vat && Number(c.amount) > 0 ? `VAT KES ${fmtAmt(costVat(c))}` : undefined}>
                  <input type="checkbox" className="h-3.5 w-3.5 shrink-0 accent-[#0B3B2E]" checked={!!c.vat} onChange={(e) => setRow(i, { vat: e.target.checked })} aria-label="VAT charged" />
                  {c.vat && (
                    <span className="flex min-w-0 items-center gap-0.5">
                      <input type="number" min="0" max="100" step="any" className={`${tableInputClass} w-12 text-right tabular-nums`} value={c.vatRate} onChange={(e) => setRow(i, { vatRate: e.target.value })} aria-label="VAT %" />
                      <span className="text-[10px] text-slate-500">%</span>
                    </span>
                  )}
                </div>
              </td>
              <td className="px-2 py-1">
                <div className="flex gap-1">
                  <AppSelect className="w-28 shrink-0" value={c.payTo} onChange={(v) => setRow(i, { payTo: v || "supplier" })} options={payOptions} size="sm" />
                  {c.payTo === "other" && (
                    <AppSelect className="min-w-0 flex-1" value={c.party} onChange={(v) => setRow(i, { party: v ?? "" })} options={supplierOptions} placeholder="Who?" searchable size="sm"
                      createLabel="Add new supplier" onCreate={() => quick.open("supplier", { onCreated: (s) => setRow(i, { party: s._id }) })} />
                  )}
                  {c.payTo === "paid" && (
                    <AppSelect className="min-w-0 flex-1" value={c.cashbookAccountId} onChange={(v) => setRow(i, { cashbookAccountId: v ?? "" })} options={cashbookOptions} placeholder="Paid from…" searchable size="sm" />
                  )}
                </div>
              </td>
              <td className="px-2 py-1">
                <input className={tableInputClass} value={c.reference} onChange={(e) => setRow(i, { reference: e.target.value })} placeholder="Invoice no." />
              </td>
              <td className="px-1 py-1 text-center">
                <button type="button" title="Remove" onClick={() => onChange(rows.length > 1 ? rows.filter((_, j) => j !== i) : [emptyCost()])} className={actionBtnDanger}><FaTimes size={11} /></button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center justify-between gap-2 px-2 py-1.5">
        <button type="button" onClick={() => onChange([...rows, emptyCost()])} className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-[#0B3B2E] hover:underline">
          <FaPlus size={9} /> Add cost
        </button>
        <span className="truncate text-[11px] text-slate-600" title={HINT}>{HINT}</span>
        {total > 0 && <span className="shrink-0 text-xs text-slate-700">Extra <span className="font-black tabular-nums text-slate-900">KES {fmtAmt(total)}</span>{vat > 0 && <span className="ml-1.5 text-slate-500">+ VAT {fmtAmt(vat)}</span>}</span>}
      </div>
      <Preview lines={lines} rows={rows} />
      {quick.element}
    </Section>
  );
};

// ── A delivery's extra costs (receipts list) ─────────────────────────────────
const whoText = (c, po) => (c.payTo === "paid" ? `Paid from ${c.cashbookAccountId?.name || "cash / bank"}`
  : c.payTo === "other" ? c.party?.name || "Another supplier" : po.supplier?.name || "This supplier");

/** Add costs for a bill that came after the goods. onSaved(po) with the updated order. */
const AddExtraCostModal = ({ po, receipt, onClose, onSaved }) => {
  const ec = useExtraCostsState();
  const [saving, setSaving] = useState(false);
  const lines = useMemo(() => (receipt.lines || []).filter((l) => Number(l.qty) > 0)
    .map((l) => ({ key: l._id, name: l.product?.name || "-", qty: Number(l.qty), unitCost: Number(l.unitCost) })), [receipt]);
  const save = async () => {
    const { costs, error } = ec.body();
    if (error) { toast.error(error); return; }
    if (!costs.length) { toast.error("Add at least one extra cost"); return; }
    setSaving(true);
    try {
      const updated = await inventoryApi.addExtraCosts(po._id, receipt._id, costs);
      toast.success("Extra costs added to the stock cost");
      onSaved(updated);
    } catch (err) {
      toast.error(apiError(err, "Could not add the extra costs"));
      setSaving(false);
    }
  };
  return (
    <Modal title={`Add extra cost · ${po.poNumber}`} onClose={onClose} extraWide
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="button" onClick={save} disabled={saving} className={footerPrimary}>{saving ? "Saving…" : `Add · KES ${fmtAmt(ec.total)}`}</button>
        </>
      }
    >
      <p className="mb-2 text-[11px] text-slate-600">For a bill that came after the goods. The share of units already sold goes to cost of sales.</p>
      <ExtraCostsEditor rows={ec.rows} onChange={ec.setRows} lines={lines} supplierName={po.supplier?.name} />
    </Modal>
  );
};

/** One delivery's extra costs, with Add (later bill) and Remove. onChanged(po) after a change. */
export const ReceiptExtraCosts = ({ po, receipt, onChanged }) => {
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(null);
  const costs = receipt.extraCosts || [];
  const active = receipt.status === "active";
  if (!costs.length && !active) return null;

  const remove = async (c) => {
    if (!(await confirm({
      title: "Remove extra cost",
      message: `Remove ${c.description} (KES ${fmtAmt(c.amount)})? Its share comes back off the stock's cost (or out of cost of sales for units already sold) and the amount owed is reversed.`,
      confirmText: "Remove", isDangerous: true,
    }))) return;
    setBusy(c._id);
    try {
      const updated = await inventoryApi.removeExtraCost(po._id, receipt._id, c._id);
      toast.success("Extra cost removed");
      onChanged(updated);
    } catch (err) {
      toast.error(apiError(err, "Could not remove the extra cost"));
    } finally { setBusy(null); }
  };

  return (
    <div className="border-t border-slate-200">
      <div className="flex items-center justify-between bg-slate-50 px-2 py-1">
        <span className="text-[10px] font-black uppercase tracking-wide text-slate-600">Extra costs</span>
        {active && <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline"><FaPlus size={8} /> Add extra cost</button>}
      </div>
      {costs.length > 0 && (
        <table className="w-full table-fixed text-xs">
          <tbody>
            {costs.map((c) => {
              const on = c.status === "active";
              return (
                <tr key={c._id} className={`border-t border-slate-100 ${on ? "" : "text-slate-500 line-through"}`}>
                  <td className="truncate px-2 py-1" title={[c.description, c.reference].filter(Boolean).join(" · ")}>
                    <span className="font-semibold text-slate-900">{c.description}</span>
                    {c.reference && <span className="ml-1.5 text-slate-500">· {c.reference}</span>}
                    <span className="ml-1.5 text-slate-500">· by {c.spreadBy === "qty" ? "quantity" : "value"}</span>
                  </td>
                  <td className="w-[28%] truncate px-2 py-1 text-slate-700">{whoText(c, po)}</td>
                  <td className="w-24 px-2 py-1 text-right font-semibold tabular-nums">{fmtAmt(c.amount)}</td>
                  <td className="w-24 px-2 py-1 text-right tabular-nums text-slate-600">{Number(c.vatAmount) > 0 ? `VAT ${fmtAmt(c.vatAmount)}` : "-"}</td>
                  <td className="w-20 px-2 py-1"><Pill tone={on ? "green" : "red"}>{on ? "Active" : "Removed"}</Pill></td>
                  <td className="w-9 px-1 py-1 text-center">
                    {on && active && <button type="button" title="Remove" disabled={busy === c._id} onClick={() => remove(c)} className={actionBtnDanger}><FaTimes size={11} /></button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {adding && <AddExtraCostModal po={po} receipt={receipt} onClose={() => setAdding(false)} onSaved={(updated) => { setAdding(false); onChanged(updated); }} />}
    </div>
  );
};
