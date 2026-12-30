import React from "react";
import { FaPlus, FaTrash } from "react-icons/fa";
import { fmtKES } from "../../services/propertySaleApi";
import { labelClass, inputClass, round2, FREQUENCY_OPTIONS, DEPOSIT_MODE_OPTIONS } from "./saleScheduleRules";
import CurrencyInput from "../../components/common/CurrencyInput";
import TextArea from "../../components/common/TextArea";

// Compact, editable rows (one header row, thin h-7 input rows) — a generated even-split rarely matches a
// real negotiated schedule exactly, so every row stays editable and rows can be added/removed freely.
export function ScheduleRowsEditor({ items, setItems, agreedPrice }) {
  const total = items.reduce((s, i) => s + Number(i.expectedAmount || 0), 0);
  return (
    <div>
      <div className="max-h-64 overflow-y-auto border border-slate-200 bg-white">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-slate-100">
            <tr className="text-left text-[9px] font-black uppercase tracking-wide text-slate-500">
              <th className="px-2 py-1.5 w-36">Due Date</th>
              <th className="px-2 py-1.5 w-32">Amount (KES)</th>
              <th className="px-2 py-1.5">Description</th>
              <th className="px-2 py-1.5 w-8"></th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => (
              <tr key={idx} className="border-t border-slate-100">
                <td className="px-2 py-1">
                  <input type="date" value={item.dueDate} onChange={(e) => setItems((prev) => prev.map((x, i) => i === idx ? { ...x, dueDate: e.target.value } : x))} className={`${inputClass} font-normal`} />
                </td>
                <td className="px-2 py-1">
                  <CurrencyInput prefix={null} value={item.expectedAmount} onChange={(e) => setItems((prev) => prev.map((x, i) => i === idx ? { ...x, expectedAmount: e.target.value } : x))} inputClassName={`${inputClass} font-mono font-normal`} />
                </td>
                <td className="px-2 py-1">
                  <TextArea value={item.description} onChange={(e) => setItems((prev) => prev.map((x, i) => i === idx ? { ...x, description: e.target.value } : x))} placeholder={`Installment ${idx + 1}`} maxRows={3} />
                </td>
                <td className="px-2 py-1">
                  <button type="button" onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))} className="flex h-7 w-7 items-center justify-center border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100">
                    <FaTrash size={8} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-1.5 flex items-center justify-between">
        <button type="button" onClick={() => setItems((prev) => [...prev, { dueDate: "", expectedAmount: "", description: `Installment ${prev.length + 1}` }])} className="inline-flex items-center gap-1 border border-[#B7C9C0] bg-[#F1F6F3] px-2.5 py-1 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#B7C9C0]/40">
          <FaPlus size={7} /> Add Installment
        </button>
        {items.length > 0 && (
          <div className="text-[10px]">
            <span className="text-slate-500">Total: </span>
            <span className={`font-black ${Math.abs(total - agreedPrice) < 1 ? "text-emerald-700" : "text-rose-600"}`}>
              {fmtKES(total)}
            </span>
            <span className="text-slate-400"> / {fmtKES(agreedPrice)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// The full inline generator block — deposit mode toggle, count/frequency/first-due inputs, Generate
// button, and the row editor once rows exist. `onFieldChange(patch)` is the caller's own
// updateScheduleInput-style handler so the "ask before regenerating over manual edits" behavior stays
// identical on both pages that use this.
export function SchedulePreviewSection({ form, onFieldChange, onGenerate, setScheduleRows }) {
  return (
    <div className="border border-slate-200 bg-slate-50 px-3 py-2.5">
      <div className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-slate-600">Payment Schedule</div>
      <div className="grid items-end gap-3 sm:grid-cols-5">
        <div>
          <label className={labelClass}>Deposit</label>
          <div className="flex gap-1">
            {form.depositMode === "percent" ? (
              <input type="number" min="0" value={form.depositValue} onChange={(e) => onFieldChange({ depositValue: e.target.value })} className={inputClass} placeholder="e.g. 25" />
            ) : (
              <CurrencyInput value={form.depositValue} onChange={(e) => onFieldChange({ depositValue: e.target.value })} inputClassName={inputClass.replace("px-2.5", "pl-10 pr-2.5")} placeholder="2,000,000.00" />
            )}
            <div className="flex shrink-0 border border-slate-200 bg-white">
              {DEPOSIT_MODE_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => onFieldChange({ depositMode: o.value })}
                  className={`px-2 text-[10px] font-black ${form.depositMode === o.value ? "bg-[#0B3B2E] text-white" : "text-slate-500 hover:bg-slate-50"}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          {form.depositMode === "percent" && Number(form.depositValue) > 0 && Number(form.agreedPrice) > 0 && (
            <p className="mt-1 text-[10px] text-slate-500">= {fmtKES(round2((Number(form.agreedPrice) * Number(form.depositValue)) / 100))}</p>
          )}
        </div>
        <div>
          <label className={labelClass}># of Installments</label>
          <input type="number" min="0" value={form.installmentCount} onChange={(e) => onFieldChange({ installmentCount: e.target.value })} className={inputClass} placeholder="e.g. 12" />
        </div>
        <div>
          <label className={labelClass}>Frequency</label>
          <select value={form.frequency} onChange={(e) => onFieldChange({ frequency: e.target.value })} className={inputClass}>
            {FREQUENCY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div>
          <label className={labelClass}>First Installment Due</label>
          <input type="date" value={form.firstInstallmentDate} onChange={(e) => onFieldChange({ firstInstallmentDate: e.target.value })} className={inputClass} />
        </div>
        <div>
          <button type="button" onClick={onGenerate} className="h-7 w-full border border-[#B7C9C0] bg-[#F1F6F3] text-xs font-bold text-[#0B3B2E] hover:bg-[#B7C9C0]/40">
            Generate
          </button>
        </div>
      </div>
      {form.scheduleRows.length > 0 && (
        <div className="mt-2.5">
          <ScheduleRowsEditor items={form.scheduleRows} setItems={setScheduleRows} agreedPrice={Number(form.agreedPrice) || 0} />
        </div>
      )}
    </div>
  );
}
