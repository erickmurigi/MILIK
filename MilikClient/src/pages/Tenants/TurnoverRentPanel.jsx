// Turnover (percentage) rent for a retail lease: the share of reported monthly gross sales above a
// breakpoint, billed on top of base rent as a one-off rent invoice (server: turnoverRentService.js).
import React, { useMemo, useState } from "react";
import { toast } from "react-toastify";
import { FaChartLine, FaPlus } from "react-icons/fa";
import { adminRequests } from "../../utils/requestMethods";
import { fmtDate } from "../../utils/dates";
import TextArea from "../../components/common/TextArea";

const money = (n) => `KES ${Number(n || 0).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;
const thisMonth = () => new Date().toISOString().slice(0, 7);
const inputCls = "h-7 w-full border border-slate-300 bg-white px-2 text-[11px] text-slate-900 outline-none focus:border-[#0B3B2E]";
const labelCls = "mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-slate-500";

export default function TurnoverRentPanel({ lease, canEdit = true, onChanged }) {
  const saved = lease?.turnoverRent || {};
  const [settings, setSettings] = useState(() => ({
    enabled: Boolean(saved.enabled),
    percentage: saved.percentage || "",
    breakpointType: saved.breakpointType || "natural",
    breakpointAmount: saved.breakpointAmount || "",
  }));
  const [editing, setEditing] = useState(false);
  const [report, setReport] = useState({ month: thisMonth(), grossSales: "", note: "" });
  const [busy, setBusy] = useState("");

  const monthlyRent = Number(lease?.rentAmount || 0);
  const pct = Number(settings.percentage || 0);
  const breakpoint = settings.breakpointType === "fixed"
    ? Number(settings.breakpointAmount || 0)
    : pct > 0 ? monthlyRent / (pct / 100) : 0;
  const preview = useMemo(
    () => Math.max(0, Number(report.grossSales || 0) - breakpoint) * (pct / 100),
    [report.grossSales, breakpoint, pct]
  );
  const reports = useMemo(
    () => [...(lease?.turnoverReports || [])].sort((a, b) => new Date(b.periodStart) - new Date(a.periodStart)),
    [lease?.turnoverReports]
  );

  if (!lease?._id) return null;

  const saveSettings = async () => {
    setBusy("settings");
    try {
      await adminRequests.put(`/leases/${lease._id}/turnover`, {
        enabled: settings.enabled,
        percentage: Number(settings.percentage || 0),
        breakpointType: settings.breakpointType,
        breakpointAmount: Number(settings.breakpointAmount || 0),
      });
      toast.success("Turnover rent settings saved");
      setEditing(false);
      await onChanged?.();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Could not save the settings");
    } finally {
      setBusy("");
    }
  };

  const submitReport = async () => {
    if (report.grossSales === "" || Number(report.grossSales) < 0) { toast.error("Enter the month's gross sales."); return; }
    setBusy("report");
    try {
      const res = await adminRequests.post(`/leases/${lease._id}/turnover/reports`, {
        periodStart: `${report.month}-01`,
        grossSales: Number(report.grossSales),
        note: report.note,
      });
      toast.success(res.data?.invoiceNumber ? `Turnover rent billed on ${res.data.invoiceNumber}` : "Sales recorded — below the breakpoint, nothing to bill");
      setReport({ month: thisMonth(), grossSales: "", note: "" });
      await onChanged?.();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Could not record the sales");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="m-3 border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5">
        <div className="flex items-center gap-2 text-slate-800">
          <FaChartLine size={10} />
          <span className="text-[11px] font-black uppercase tracking-wide">Turnover rent</span>
          {saved.enabled
            ? <span className="text-[11px] text-slate-600">· {saved.percentage}% of monthly sales above {saved.breakpointType === "fixed" ? money(saved.breakpointAmount) : `${money(breakpoint)} (natural breakpoint)`}</span>
            : <span className="text-[11px] text-slate-500">· not set up — for retail tenants who pay a share of their sales</span>}
        </div>
        {canEdit && !editing && (
          <button onClick={() => setEditing(true)} className="h-6 border border-slate-300 bg-white px-2 text-[10px] font-bold text-slate-700 hover:bg-slate-50">
            {saved.enabled ? "Edit" : "Set up"}
          </button>
        )}
      </div>

      {editing && (
        <div className="grid grid-cols-1 items-end gap-2 border-b border-slate-100 p-2.5 md:grid-cols-[auto_1fr_1fr_1fr_auto]">
          <label className="flex h-7 items-center gap-1.5 text-[11px] font-bold text-slate-800">
            <input type="checkbox" checked={settings.enabled} onChange={(e) => setSettings((p) => ({ ...p, enabled: e.target.checked }))} />
            Charge turnover rent
          </label>
          <div>
            <label className={labelCls}>Percentage of sales</label>
            <input type="number" min="0" max="100" step="0.01" className={inputCls} value={settings.percentage} onChange={(e) => setSettings((p) => ({ ...p, percentage: e.target.value }))} placeholder="e.g. 5" />
          </div>
          <div>
            <label className={labelCls}>Breakpoint</label>
            <select className={inputCls} value={settings.breakpointType} onChange={(e) => setSettings((p) => ({ ...p, breakpointType: e.target.value }))}>
              <option value="natural">Natural — base rent ÷ percentage</option>
              <option value="fixed">Fixed monthly sales amount</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>{settings.breakpointType === "fixed" ? "Breakpoint (monthly sales)" : "Natural breakpoint"}</label>
            {settings.breakpointType === "fixed"
              ? <input type="number" min="0" className={inputCls} value={settings.breakpointAmount} onChange={(e) => setSettings((p) => ({ ...p, breakpointAmount: e.target.value }))} />
              : <div className="flex h-7 items-center text-[11px] font-semibold text-slate-700">{pct > 0 ? money(breakpoint) : "—"}</div>}
          </div>
          <div className="flex gap-1.5">
            <button onClick={() => setEditing(false)} className="h-7 border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700">Cancel</button>
            <button onClick={saveSettings} disabled={busy === "settings"} className="h-7 bg-[#0B3B2E] px-2.5 text-[11px] font-black text-white disabled:opacity-60">{busy === "settings" ? "Saving…" : "Save"}</button>
          </div>
        </div>
      )}

      {saved.enabled && canEdit && (
        <div className="grid grid-cols-1 items-end gap-2 border-b border-slate-100 p-2.5 md:grid-cols-[140px_1fr_1.4fr_auto]">
          <div>
            <label className={labelCls}>Sales month</label>
            <input type="month" max={thisMonth()} className={inputCls} value={report.month} onChange={(e) => setReport((p) => ({ ...p, month: e.target.value }))} />
          </div>
          <div>
            <label className={labelCls}>Gross sales reported</label>
            <input type="number" min="0" className={inputCls} value={report.grossSales} onChange={(e) => setReport((p) => ({ ...p, grossSales: e.target.value }))} placeholder="0.00" />
          </div>
          <div>
            <label className={labelCls}>Note</label>
            <TextArea value={report.note} onChange={(e) => setReport((p) => ({ ...p, note: e.target.value }))} placeholder="e.g. per tenant's certified sales report" />
          </div>
          <button onClick={submitReport} disabled={busy === "report"} className="flex h-7 items-center gap-1.5 bg-[#0B3B2E] px-3 text-[11px] font-black text-white disabled:opacity-60">
            <FaPlus size={9} /> {busy === "report" ? "Billing…" : report.grossSales !== "" ? `Record · bill ${money(preview)}` : "Record sales"}
          </button>
        </div>
      )}

      {reports.length > 0 && (
        <table className="w-full text-[11px]">
          <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-widest text-slate-600">
            <tr>
              <th className="px-3 py-1 text-left">Month</th>
              <th className="px-3 py-1 text-right">Sales</th>
              <th className="px-3 py-1 text-right">Breakpoint</th>
              <th className="px-3 py-1 text-right">Turnover rent</th>
              <th className="px-3 py-1 text-left">Invoice</th>
              <th className="px-3 py-1 text-left">Recorded</th>
            </tr>
          </thead>
          <tbody>
            {reports.map((r) => (
              <tr key={r._id || r.periodStart} className="border-t border-slate-100">
                <td className="px-3 py-1 font-semibold text-slate-900">{r.periodLabel}</td>
                <td className="px-3 py-1 text-right tabular-nums">{money(r.grossSales)}</td>
                <td className="px-3 py-1 text-right tabular-nums text-slate-600">{money(r.breakpoint)}</td>
                <td className="px-3 py-1 text-right font-bold tabular-nums">{r.turnoverRent > 0 ? money(r.turnoverRent) : <span className="font-normal text-slate-400">below breakpoint</span>}</td>
                <td className="px-3 py-1 text-slate-700">{r.invoiceNumber || "—"}</td>
                <td className="px-3 py-1 text-slate-500" title={r.note || ""}>{fmtDate(r.reportedAt)}{r.note ? ` · ${r.note}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
