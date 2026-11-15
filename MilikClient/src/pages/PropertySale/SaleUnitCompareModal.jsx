import React from "react";
import { fmtKES } from "../../services/propertySaleApi";
import { STATUS_LABEL } from "../../utils/saleListingConstants";
import Modal from "../../components/common/Modal";

// Pure client-side composition over rows the page already fetched — no new API call.
const ROWS = [
  { label: "Project / Unit", value: (u) => [u.project?.name, u.unitNumber].filter(Boolean).join(" · ") || u.listingNumber },
  { label: "Block", value: (u) => u.block || "—" },
  { label: "Floor", value: (u) => u.floor || "—" },
  { label: "Type", value: (u) => String(u.propertyType || "—").replace(/_/g, " ") },
  { label: "Net Area", value: (u) => (u.netArea != null ? `${u.netArea} ${u.sizeUnit || ""}`.trim() : "—") },
  { label: "Gross Area", value: (u) => (u.grossArea != null ? `${u.grossArea} ${u.sizeUnit || ""}`.trim() : "—") },
  { label: "Standard Price", value: (u) => `Ksh ${fmtKES(u.askingPrice)}`, strong: true },
  { label: "Approved Price", value: (u) => (u.approvedPrice != null && u.approvedPrice < u.askingPrice ? `Ksh ${fmtKES(u.approvedPrice)}` : "—"), tone: "amber" },
  { label: "Agent", value: (u) => u.assignedAgent?.fullName || u.effectiveAgent?.fullName || "—" },
  { label: "Status", value: (u) => STATUS_LABEL[u.status] || u.status },
];

export default function SaleUnitCompareModal({ units, onClose, onRemove }) {
  return (
    <Modal title={`Compare ${units.length} Unit${units.length !== 1 ? "s" : ""}`} extraWide onClose={onClose}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] border-collapse text-xs">
          <thead>
            <tr>
              <th className="w-32 shrink-0 border-b border-slate-200 bg-slate-50 px-2 py-2 text-left text-[9px] font-black uppercase tracking-wider text-slate-400"> </th>
              {units.map((u) => (
                <th key={u._id} className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-left">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-[#0B3B2E]">{u.unitNumber || u.listingNumber}</span>
                    {onRemove && (
                      <button type="button" onClick={() => onRemove(u._id)} className="text-[10px] font-bold text-slate-400 hover:text-rose-600">✕</button>
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row.label} className="border-b border-slate-100">
                <td className="px-2 py-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400">{row.label}</td>
                {units.map((u) => (
                  <td key={u._id} className={`px-3 py-1.5 font-semibold ${row.tone === "amber" ? "text-amber-600" : row.strong ? "text-slate-900 font-black" : "text-slate-700"}`}>
                    {row.value(u)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
