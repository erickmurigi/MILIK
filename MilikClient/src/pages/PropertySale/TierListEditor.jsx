import React from "react";
import { FaTimes } from "react-icons/fa";

const cellInputClass = "h-6 w-full border border-slate-300 bg-white px-2 text-right text-[11px] font-semibold tabular-nums text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const th = "px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-white";

// Editable list of { thresholdPct, releasePct } tiers — shared by the company-wide Commission Release
// Schedule (Settings) and any deal-level override of it (SaleDealFormModal / SaleCommissions), since both
// edit the exact same shape and need the exact same add/remove/validate behavior. Laid out as a compact table
// (one ~28px row per tier) like the other settings lists.
export default function TierListEditor({ tiers, setTiers, label }) {
  const setField = (i, field) => (e) =>
    setTiers((rows) => rows.map((r, idx) => (idx === i ? { ...r, [field]: Number(e.target.value || 0) } : r)));
  const totalReleased = tiers.reduce((s, t) => s + Number(t.releasePct || 0), 0);
  const overAllocated = totalReleased > 100;

  return (
    <div>
      {label && <div className="mb-1 text-[11px] font-bold text-slate-800">{label}</div>}
      <table className="w-full border border-slate-200 text-[11px]">
        <thead className="bg-[#0B3B2E]">
          <tr>
            <th className={`${th} w-10 text-center`}>#</th>
            <th className={`${th} text-right`}>% of price paid</th>
            <th className={`${th} text-right`}>% released</th>
            <th className="w-8" aria-label="Remove" />
          </tr>
        </thead>
        <tbody>
          {tiers.length === 0 ? (
            <tr>
              <td colSpan={4} className="px-3 py-2 text-center text-[10px] text-slate-400">No tiers yet — nothing releases until one is added.</td>
            </tr>
          ) : (
            tiers.map((tier, i) => (
              <tr key={i} className={`border-b border-gray-100 ${i % 2 ? "bg-slate-50/60" : "bg-white"}`}>
                <td className="border-r border-gray-100 px-3 py-0.5 text-center font-bold text-slate-400">{i + 1}</td>
                <td className="border-r border-gray-100 px-2 py-0.5">
                  <input type="number" min="0" max="100" step="1" value={tier.thresholdPct} onChange={setField(i, "thresholdPct")} className={cellInputClass} aria-label={`Tier ${i + 1} % of price paid`} />
                </td>
                <td className="border-r border-gray-100 px-2 py-0.5">
                  <input type="number" min="0" max="100" step="1" value={tier.releasePct} onChange={setField(i, "releasePct")} className={cellInputClass} aria-label={`Tier ${i + 1} % of commission released`} />
                </td>
                <td className="px-1 py-0.5 text-center">
                  <button type="button" onClick={() => setTiers((rows) => rows.filter((_, idx) => idx !== i))} title="Remove tier"
                    className="p-1 text-red-600 hover:bg-red-50 hover:text-red-800">
                    <FaTimes size={10} />
                  </button>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <div className="mt-1 flex items-center justify-between">
        <button type="button" onClick={() => setTiers((rows) => [...rows, { thresholdPct: 0, releasePct: 0 }])}
          className="text-[10px] font-bold text-[#0B3B2E] hover:underline">
          + Add tier
        </button>
        {tiers.length > 0 && (
          <span className={`text-[10px] font-bold tabular-nums ${overAllocated ? "text-red-600" : "text-slate-500"}`}>
            Total released {totalReleased}%{overAllocated ? " — over 100%" : ""}
          </span>
        )}
      </div>
    </div>
  );
}
