// Shared header bar for detail-panel sections (Deal panel, Deposit-only panel, etc.) — one
// consistent look (icon + label on the left, that section's own action on the right) instead of
// each section hand-rolling its own bare uppercase label. Split out from SaleDeals.jsx so both
// SaleDeals.jsx and SaleDepositOnly.jsx can import it without a circular dependency between them.
export const PanelSectionHeader = ({ icon: Icon, label, children, divider = false, className = "" }) => (
  <div className={`flex flex-shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-1.5 ${divider ? "border-t" : ""} ${className}`}>
    <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-600">
      <Icon size={10} className="text-slate-400" />{label}
    </span>
    {children}
  </div>
);
