// Shared "actual vs target" progress bar — originally local to SaleProjectDetail.jsx (per-project
// targetUnits/targetValue), now also used by PropertySaleDashboard.jsx (company-wide sales targets).
// Caller must only render this once target > 0 — it doesn't guard against a zero/negative target itself.
const TargetBar = ({ label, actual, target, format }) => {
  const pct = target > 0 ? Math.min(100, (actual / target) * 100) : 0;
  return (
    <div className="min-w-[200px] flex-1">
      <div className="mb-0.5 flex items-baseline justify-between gap-2 text-[10px] font-semibold text-slate-500">
        <span>{label}</span>
        <span className="tabular-nums">{format(actual)} of {format(target)} ({Math.round((actual / target) * 100)}%)</span>
      </div>
      <div className="h-1.5 bg-slate-100"><div className="h-full bg-[#0B3B2E]" style={{ width: `${pct}%` }} /></div>
    </div>
  );
};

export default TargetBar;
