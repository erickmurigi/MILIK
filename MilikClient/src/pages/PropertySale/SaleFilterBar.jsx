import React from "react";
import { FaRedoAlt, FaSearch } from "react-icons/fa";
import AppSelect from "../../components/common/AppSelect";
import ListToolbar from "../../components/common/ListToolbar";
import CurrencyInput from "../../components/common/CurrencyInput";

// Same toolbar-input sizing as ListToolbar.Input, applied to CurrencyInput (prefix="" — a
// toolbar-sized filter has no room for "KES") so a money filter looks identical to every other
// filter control but gets the one shared money format used everywhere else in the app
// (components/common/CurrencyInput.jsx — 2dp, format-on-blur). Never a module-local
// reimplementation of money formatting.
const amountFilterClass = (active) =>
  `h-[22px] w-full shrink-0 border px-2 text-[10px] text-right tabular-nums focus:outline-none focus:ring-1 focus:ring-[#0B3B2E] ${active ? "border-[#0B3B2E] bg-[#F1F6F3] text-[#0B3B2E]" : "border-slate-200 bg-white"}`;

export const FilterSearch = ({ value, onChange, placeholder, width = 160 }) => (
  <div className="relative shrink-0" style={{ width }}>
    <FaSearch className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-[8px] text-slate-400" />
    <ListToolbar.Input
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      className="w-full pl-5"
      width=""
    />
  </div>
);

export const FilterDate = ({ value, onChange, title }) => (
  <ListToolbar.Input
    type="date"
    value={value}
    onChange={onChange}
    title={title}
    className={value ? "border-[#0B3B2E] bg-[#F1F6F3] text-[#0B3B2E]" : ""}
  />
);

// The app-wide toolbar date range (components/common/ListToolbar.jsx: quick pick + From — To), so every
// Property Sales list gets the same Today / This Month / This Year picks as the other modules.
// Pass onChange({ from, to }) to set both ends at once (a quick pick changes both). The older
// onFromChange/onToChange pair (input-event shape) still works: only the end that changed is called.
export const FilterDateRange = ({ from = "", to = "", onChange, onFromChange, onToChange }) => (
  <div className="flex shrink-0 items-center gap-1">
    <ListToolbar.DateRange
      from={from}
      to={to}
      onChange={(next) => {
        if (onChange) { onChange(next); return; }
        if (next.from !== from) onFromChange?.({ target: { value: next.from } });
        if (next.to !== to) onToChange?.({ target: { value: next.to } });
      }}
    />
  </div>
);

// Same shape as FilterDateRange, for a plain (non-money) numeric range — area, counts, etc.
// `width` matches ListToolbar.Input's own prop so callers can size it like any other toolbar input.
// For a MONEY range (price, amount, balance, …) use FilterAmountRange below instead — never this
// one — so every money filter in the app shares the same thousand-separator formatting as CurrencyInput.
export const FilterNumberRange = ({ from, to, onFromChange, onToChange, minPlaceholder = "Min", maxPlaceholder = "Max", width = "w-[80px]" }) => (
  <div className="flex shrink-0 items-center gap-1">
    <ListToolbar.Input type="number" value={from} onChange={onFromChange} placeholder={minPlaceholder} width={width} className={from !== "" && from != null ? "border-[#0B3B2E] bg-[#F1F6F3] text-[#0B3B2E]" : ""} />
    <span className="text-[9px] font-semibold text-slate-400">—</span>
    <ListToolbar.Input type="number" value={to} onChange={onToChange} placeholder={maxPlaceholder} width={width} className={to !== "" && to != null ? "border-[#0B3B2E] bg-[#F1F6F3] text-[#0B3B2E]" : ""} />
  </div>
);

// The money equivalent of FilterNumberRange — reuses CurrencyInput, the one money-formatting
// component shared across the whole app, so a price/amount filter always matches how that same
// value would be typed on a form. onFromChange/onToChange fire like a normal input's onChange
// (e.target.value is the raw numeric string) — same event shape as every other Filter* control
// here, since CurrencyInput itself normalizes to that shape.
export const FilterAmountRange = ({ from, to, onFromChange, onToChange, minPlaceholder = "Min", maxPlaceholder = "Max", width = "w-[90px]" }) => (
  <div className="flex shrink-0 items-center gap-1">
    <CurrencyInput value={from} onChange={onFromChange} prefix="" placeholder={minPlaceholder} className={`shrink-0 ${width}`} inputClassName={amountFilterClass(from !== "" && from != null)} />
    <span className="text-[9px] font-semibold text-slate-400">—</span>
    <CurrencyInput value={to} onChange={onToChange} prefix="" placeholder={maxPlaceholder} className={`shrink-0 ${width}`} inputClassName={amountFilterClass(to !== "" && to != null)} />
  </div>
);

/**
 * SaleFilterBar — single toolbar row
 *
 * Props:
 *   leading   — ReactNode rendered before the filter controls (stats strip, record count, etc.)
 *   children  — filter controls (FilterSearch, AppSelects, FilterDateRange, …)
 *   onReset   — shows Reset button when provided
 *   activeCount — highlights Reset when > 0
 *   trailing  — ReactNode rendered after Reset (Refresh, Print, etc.)
 *   onSubmit  — makes the bar a form, so Enter in the search box (or a type="submit" Search button) runs it
 */
const SaleFilterBar = ({ leading, children, onReset, activeCount = 0, trailing, onSubmit }) => {
  const Bar = onSubmit ? "form" : "div";
  return (
  <Bar
    onSubmit={onSubmit}
    className="filter-bar flex shrink-0 items-center gap-1.5 overflow-x-auto border border-slate-200 bg-white px-2 py-1"
    style={{ borderLeft: "3px solid #0B3B2E" }}
  >
    {/* Stats / leading content */}
    {leading && (
      <>
        {leading}
        {children && <span className="shrink-0 select-none text-slate-200">·</span>}
      </>
    )}

    {/* Filter controls */}
    {children}

    {/* Reset */}
    {onReset && (
      <ListToolbar.Button
        icon={FaRedoAlt}
        variant={activeCount > 0 ? "primary" : "outline"}
        className="ml-auto"
        onClick={onReset}
      >
        Reset
        {activeCount > 0 && (
          <span className="flex h-3.5 min-w-[14px] items-center justify-center bg-white/25 px-1 text-[8px] font-black">
            {activeCount}
          </span>
        )}
      </ListToolbar.Button>
    )}

    {/* Trailing actions (Refresh, Print, etc.) */}
    {trailing && <div className={`${onReset ? "" : "ml-auto"} flex shrink-0 items-center gap-1`}>{trailing}</div>}
  </Bar>
  );
};

export default SaleFilterBar;
