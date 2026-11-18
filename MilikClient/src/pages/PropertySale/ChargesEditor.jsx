import React from "react";
import { FaPlus, FaTrash } from "react-icons/fa";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import { calcChargeAmount } from "./chargeCalc";

const inputClass = "h-7 w-full border border-slate-200 bg-white px-2.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20 text-right";

// A row's `key` is for React only (stable across add/remove, unlike array index) — stripped by the
// backend's own sanitizeAdditionalCharges, which only ever reads chargeType/label/amount per row.
// `calcContext` (the current listing/offer's price/size/monthlyServiceCharge) lets a charge type with
// a calculation rule suggest its amount — see chargeCalc.js. A charge type with no rule (calcMethod
// "fixed", the default for every charge type that existed before this feature) always returns no
// suggestion, so the row starts blank exactly as it always has.
const newChargeLine = (chargeTypeOptions = [], calcContext, seed = {}) => {
  const def = chargeTypeOptions[0];
  const suggested = def ? calcChargeAmount(def, calcContext) : null;
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    chargeType: def?.value || "",
    label: def?.label || "",
    amount: suggested != null ? suggested : "",
    ...seed,
  };
};

// Controlled editor for a deal/offer's additionalCharges — Property Purchase Price stays its own
// dedicated field wherever this is used; this only ever edits the EXTRA charges (Water Deposit,
// Survey Fee, etc.) riding alongside it. Renders nothing when the business has no charge types
// configured, so an agency-model company's offer/deal form looks exactly as it did before this
// feature existed.
const ChargesEditor = ({ charges, onChange, chargeTypeOptions, calcContext }) => {
  if (!chargeTypeOptions?.length) return null;

  const rows = charges?.length ? charges : [];
  const addRow = () => onChange([...rows, newChargeLine(chargeTypeOptions, calcContext)]);
  const removeRow = (key) => onChange(rows.filter((r) => r.key !== key));
  const updateRow = (key, patch) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const total = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-bold text-slate-700">Additional Charges</label>
        <button type="button" onClick={addRow} className="flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline">
          <FaPlus size={9} /> Add charge
        </button>
      </div>
      {rows.length > 0 && (
        <div className="overflow-hidden border border-slate-200">
          <table className="w-full text-[12px]">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
              <tr>
                <th className="px-2 py-1.5 text-left">Charge Type</th>
                <th className="px-2 py-1.5 text-right">Amount (KES)</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => (
                <tr key={row.key}>
                  <td className="px-2 py-1.5">
                    <AppSelect
                      value={row.chargeType}
                      onChange={(v) => {
                        const def = chargeTypeOptions.find((o) => o.value === v);
                        // Suggest an amount for the newly-picked type when the row doesn't already have
                        // one — never overwrites an amount the staff already typed.
                        const suggested = row.amount === "" || row.amount == null ? calcChargeAmount(def, calcContext) : null;
                        updateRow(row.key, {
                          chargeType: v ?? "", label: def?.label || row.label,
                          ...(suggested != null && { amount: suggested }),
                        });
                      }}
                      options={chargeTypeOptions}
                      size="sm"
                    />
                    {chargeTypeOptions.find((o) => o.value === row.chargeType)?.allowTBA && (row.amount === "" || Number(row.amount) === 0) && (
                      <div className="mt-0.5 text-[10px] font-semibold text-amber-600">Can be left as "To be advised" and filled in later.</div>
                    )}
                  </td>
                  <td className="px-2 py-1.5">
                    <CurrencyInput value={row.amount} onChange={(e) => updateRow(row.key, { amount: e.target.value })} inputClassName={inputClass} prefix="" placeholder="0" />
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <button type="button" onClick={() => removeRow(row.key)} className="text-rose-500 hover:text-rose-700">
                      <FaTrash size={11} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50 font-bold">
                <td className="px-2 py-1.5 text-right text-[11px] text-slate-600">Total Additional Charges</td>
                <td className="px-2 py-1.5 text-right text-[12px] text-slate-900">{total.toLocaleString()}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
};

export default ChargesEditor;
