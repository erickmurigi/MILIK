import React, { useMemo } from "react";
import { FaTimes } from "react-icons/fa";
import { fmtDateTime } from "../../utils/dates";

// Second line of defence — the server already masks these before storing/sending.
const SECRET_KEY = /password|passwd|passphrase|secret|token|api[-_]?key|signature|credential|authori[sz]ation|^pin$/i;

// Flattens the bank's notification into "path → value" rows so support can see exactly what the
// bank sent (e.g. which field carries the payer's name) without reading raw JSON.
const flatten = (value, prefix = "", out = []) => {
  if (value === null || value === undefined || value === "") return out;
  if (Array.isArray(value)) {
    value.forEach((v, i) => flatten(v, `${prefix}[${i}]`, out));
  } else if (typeof value === "object") {
    Object.entries(value).forEach(([k, v]) => {
      const path = prefix ? `${prefix}.${k}` : k;
      if (SECRET_KEY.test(k)) out.push([path, "[hidden]"]);
      else flatten(v, path, out);
    });
  } else {
    out.push([prefix, String(value)]);
  }
  return out;
};

const ACTION_LABEL = {
  receipt_reversed: "Receipt reversed",
  receipt_deleted: "Receipt deleted",
  reversal_cancelled: "Reversal cancelled — linked back",
};

/** Shows a bank / paybill notification as received, plus its receipt history. */
export default function BankPayloadModal({ title, row, onClose }) {
  const rows = useMemo(() => flatten(row?.rawPayload), [row]);
  const history = Array.isArray(row?.metadata?.releaseHistory) ? row.metadata.releaseHistory : [];
  const manual = row?.metadata?.manualAssignment;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col border border-slate-200 bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between bg-[#0B3B2E] px-4 py-3">
          <p className="text-xs font-black uppercase tracking-wide text-white">{title}</p>
          <button onClick={onClose} className="text-white/70 hover:text-white"><FaTimes size={14} /></button>
        </div>

        <div className="overflow-y-auto">
          {manual?.assignedByName && (
            <p className="border-b border-slate-200 px-4 py-1.5 text-[11px] text-slate-700">
              Assigned by hand by <strong>{manual.assignedByName}</strong>{manual.assignedAt ? <> · {fmtDateTime(manual.assignedAt)}</> : null}
            </p>
          )}
          {history.length > 0 && (
            <div className="border-b border-slate-200">
              <p className="bg-slate-50 px-4 py-1.5 text-[10px] font-black uppercase tracking-wide text-slate-500">Receipt history</p>
              {history.map((h, i) => (
                <div key={i} className="flex gap-3 border-t border-slate-100 px-4 py-1.5 text-[11px]">
                  <span className="w-32 shrink-0 tabular-nums text-slate-500">{fmtDateTime(h.at)}</span>
                  <span className="font-bold text-slate-800">{ACTION_LABEL[h.action] || h.action}</span>
                  <span className="font-mono text-slate-600">{h.receiptNumber}</span>
                  {h.reason && <span className="truncate text-slate-500">· {h.reason}</span>}
                </div>
              ))}
            </div>
          )}

          <p className="bg-slate-50 px-4 py-1.5 text-[10px] font-black uppercase tracking-wide text-slate-500">What the bank sent</p>
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-slate-400">No notification details stored for this payment.</p>
          ) : (
            <table className="w-full text-[11px]">
              <tbody>
                {rows.map(([k, v]) => (
                  <tr key={k} className="border-t border-slate-100">
                    <td className="w-2/5 px-4 py-1 font-mono text-slate-500">{k}</td>
                    <td className="break-all px-4 py-1 font-semibold text-slate-800">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
