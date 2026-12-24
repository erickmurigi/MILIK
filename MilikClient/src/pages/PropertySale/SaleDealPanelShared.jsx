// Shared building blocks for every Property Sales side panel (Deals, Buyers, Leads, Listings, Units,
// Projects). One layout everywhere: a dark header, a short pinned summary, tabs whose body gets ALL
// the remaining height, and a footer of labelled actions. Nothing above the tabs should grow with
// the record's data, so long lists are never squeezed into a sliver.
// Split out from SaleDeals.jsx so the pages and SaleDepositOnly.jsx can import it without a
// circular dependency between them.
import { FaTimes } from "react-icons/fa";

// Header bar for a section inside a tab: icon + label on the left, that section's own action on the right.
export const PanelSectionHeader = ({ icon: Icon, label, children, divider = false, className = "" }) => (
  <div className={`flex flex-shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-1.5 ${divider ? "border-t" : ""} ${className}`}>
    <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-600">
      {Icon && <Icon size={10} className="text-slate-400" />}{label}
    </span>
    {children}
  </div>
);

/**
 * The panel shell.
 *  code      – record number shown in mono (DL-00015, BYR-00012…)
 *  badges    – status chips etc., shown after the code
 *  meta      – small muted text after the badges (a date)
 *  title     – the main line (buyer · property, a name, a plot)
 *  subtitle  – optional muted line under the title
 *  summary   – pinned block under the header (PanelStats, progress…)
 *  alert     – pinned warning above the tabs (overdue follow-up, PMS hand-off failed…)
 *  tabs/activeTab/onTabChange – PanelTabs; omit for a single-view panel
 *  footer    – PanelFooter
 */
export function SalePanel({ code, badges, meta, title, subtitle, onClose, summary, alert, tabs, activeTab, onTabChange, footer, children }) {
  return (
    <div className="absolute bottom-0 right-0 top-0 z-30 flex w-full flex-col overflow-hidden border-l border-slate-200 bg-white shadow-xl sm:w-[440px]">
      <div className="flex-shrink-0 bg-[#0B3B2E] px-4 py-3 text-white">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {code && <span className="font-mono text-sm font-black leading-tight">{code}</span>}
            {badges}
            {meta && <span className="text-[10px] text-white/60">{meta}</span>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex-shrink-0 p-1 text-white/70 hover:bg-white/10 hover:text-white"><FaTimes size={13} /></button>
        </div>
        {title && <div className="mt-1.5 truncate text-xs font-bold" title={typeof title === "string" ? title : undefined}>{title}</div>}
        {subtitle && <div className="mt-0.5 truncate text-[10px] text-white/60">{subtitle}</div>}
      </div>
      {summary}
      {alert}
      {tabs && <PanelTabs tabs={tabs} active={activeTab} onChange={onTabChange} />}
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {footer}
    </div>
  );
}

// Pinned figures strip: items [{ label, value, cls }]; children render under the figures (e.g. a progress line).
export const PanelStats = ({ items, children }) => (
  <div className="flex-shrink-0 border-b border-slate-200 bg-slate-50/60">
    <div className="grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map(({ label, value, cls = "text-slate-800" }) => (
        <div key={label} className="min-w-0 border-r border-slate-200 px-2 py-2 text-center last:border-r-0">
          <div className="text-[9px] font-black uppercase tracking-wide text-slate-400">{label}</div>
          <div className={`mt-0.5 truncate text-[13px] font-black tabular-nums ${cls}`} title={typeof value === "string" ? value : undefined}>{value}</div>
        </div>
      ))}
    </div>
    {children}
  </div>
);

// Thin progress line for PanelStats.
export const PanelProgress = ({ label, pct }) => (
  <div className="flex items-center gap-2 border-t border-slate-200 px-4 py-1.5 text-[9px] font-bold text-slate-400">
    <span>{label}</span>
    <div className="h-1.5 flex-1 border border-slate-200 bg-white"><div className="h-full bg-emerald-500" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} /></div>
    <span className="w-8 text-right">{pct}%</span>
  </div>
);

// Tab strip. tabs: [{ key, label, count }] — count shows as a small number after the label when > 0.
export const PanelTabs = ({ tabs, active, onChange }) => (
  <div role="tablist" className="flex flex-shrink-0 overflow-x-auto overflow-y-hidden border-b border-slate-200 bg-white">
    {tabs.map(({ key, label, count }) => {
      const on = key === active;
      return (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={on}
          onClick={() => onChange(key)}
          className={`-mb-px flex flex-shrink-0 items-center gap-1 whitespace-nowrap border-b-2 px-3 py-2 text-[11px] font-bold ${on ? "border-[#F85A00] text-[#0B3B2E]" : "border-transparent text-slate-500 hover:text-slate-800"}`}
        >
          {label}
          {count > 0 && <span className={`px-1 text-[9px] font-black ${on ? "bg-[#0B3B2E] text-white" : "bg-slate-100 text-slate-500"}`}>{count}</span>}
        </button>
      );
    })}
  </div>
);

// One thin label/value row for a panel's details list.
export const PanelFact = ({ label, children, capitalize = false }) => (
  <div className="flex items-baseline justify-between gap-3 px-4 py-1.5 text-[11px]">
    <span className="flex-shrink-0 text-slate-400">{label}</span>
    <span className={`min-w-0 truncate text-right font-semibold text-slate-800 ${capitalize ? "capitalize" : ""}`} title={typeof children === "string" ? children : undefined}>{children}</span>
  </div>
);

// A details list from [label, value] pairs; blank values are skipped.
export const PanelFacts = ({ rows, capitalize = false }) => (
  <div className="divide-y divide-slate-100 py-1">
    {rows.filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false).map(([label, val]) => (
      <PanelFact key={label} label={label} capitalize={capitalize}>{val}</PanelFact>
    ))}
  </div>
);

// Longer free text (notes, requirements) — wraps instead of truncating.
export const PanelNote = ({ label, children, className = "text-slate-600" }) => (
  <div className="border-t border-slate-100 px-4 py-2">
    <div className="mb-0.5 text-[10px] text-slate-400">{label}</div>
    <div className={`whitespace-pre-line break-words text-[11px] leading-relaxed ${className}`}>{children}</div>
  </div>
);

export const PanelEmpty = ({ children }) => <div className="px-4 py-8 text-center text-[11px] text-slate-400">{children}</div>;

// Footer: workflow actions on the left, documents/comms on the right.
export const PanelFooter = ({ left, right }) => (
  <div className="flex flex-shrink-0 items-center gap-1 border-t border-slate-200 bg-slate-50 px-3 py-2">
    {left}
    {right && <div className="ml-auto flex flex-shrink-0 items-center gap-1">{right}</div>}
  </div>
);

const BUTTON_TONES = {
  primary: "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700",
  brand:   "border-[#0B3B2E] bg-[#0B3B2E] text-white hover:bg-[#0A3127]",
  success: "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
  outline: "border-[#B7C9C0] bg-white text-[#0B3B2E] hover:bg-[#F1F6F3]",
  warn:    "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100",
  danger:  "border-rose-200 bg-white text-rose-600 hover:bg-rose-50",
  violet:  "border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100",
  sms:     "border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100",
  email:   "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100",
};

// Footer/section button. With no label it renders icon-only (give it a title).
export const PanelButton = ({ tone = "outline", icon: Icon, label, className = "", ...rest }) => (
  <button
    type="button"
    {...rest}
    className={`inline-flex flex-shrink-0 items-center gap-1 whitespace-nowrap border text-[10px] font-bold disabled:cursor-not-allowed disabled:opacity-50 ${label ? "px-2 py-1" : "p-1.5"} ${BUTTON_TONES[tone]} ${className}`}
  >
    {Icon && <Icon size={label ? 9 : 10} />}{label}
  </button>
);
