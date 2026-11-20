import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";
import Spinner from "./Spinner";
import { FaChevronDown, FaChevronRight, FaSort, FaSortUp, FaSortDown } from "react-icons/fa";
import { getTabCache, setTabCache } from "../../hooks/useTabState";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import TableProgressBar from "./TableProgressBar";

function buildGroups(rows, groupFn) {
  const map = new Map();
  for (const row of rows) {
    const key = String(groupFn(row) ?? "Other");
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  return [...map.entries()].map(([key, items]) => ({ key, items }));
}

function SortIcon({ col, sortKey, sortDir, onSort }) {
  if (!col.sortKey || !onSort) return null;
  if (col.sortKey !== sortKey) return <FaSort className="ml-0.5 inline opacity-40" size={8} />;
  return sortDir === "asc"
    ? <FaSortUp   className="ml-0.5 inline" size={8} />
    : <FaSortDown className="ml-0.5 inline" size={8} />;
}

const MilikTable = React.memo(React.forwardRef(function MilikTable({
  columns   = [],   // { label, align?, width?, className?, sortKey? }
  rows      = [],
  rowKey    = "_id",

  renderRow,        // (row, i) => just <td>s
  renderActions,    // (row) => JSX — rendered in a final "Actions" col (stopPropagation auto)
  renderExpanded,   // (row) => JSX — collapsible detail row
  renderFooter,     // () => just <td>s — a totals row, sticky to the bottom of the scroll area

  groupBy,          // (row) => string — group label

  onRowClick,       // (row) => void
  isSelected,       // (row) => boolean
  rowClassName,     // (row, i) => extra class string

  checkboxes,
  allChecked,
  someChecked,
  onCheckAll,
  isChecked,        // (row) => boolean
  onCheckRow,       // (row) => void
  isCheckDisabled,  // (row) => boolean — greys out that row's checkbox and makes it a no-op

  sortKey,          // active sort column key
  sortDir = "asc",
  onSort,           // (key) => void

  loading,
  refreshing,       // rows are a placeholder while the real query loads (React Query isPlaceholderData) → shown faded/inert
  empty = "No records found.",

  expandedKeys: controlledExpandedKeys,   // optional — pass to drive expand/collapse from outside (e.g. an "Expand All" toolbar button)
  onExpandedKeysChange,                   // (Set) => void — required alongside expandedKeys

  minWidth,
  tableFixed,
  actionsWidth,
  stickyHeader = true,
  className,
}, ref) {
  const [internalExpandedKeys, setInternalExpandedKeys] = React.useState(new Set());
  const isExpandControlled = controlledExpandedKeys !== undefined;
  const expandedKeys = isExpandControlled ? controlledExpandedKeys : internalExpandedKeys;
  const setExpandedKeys = isExpandControlled ? onExpandedKeysChange : setInternalExpandedKeys;
  const location = useLocation();
  const internalRef = useRef(null);
  const cacheKey = location.pathname + ":scrollTop";

  // Combine forwarded ref + internal ref
  const setRef = useCallback((el) => {
    internalRef.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) ref.current = el;
  }, [ref]);

  // Restore scroll on mount
  useEffect(() => {
    const el = internalRef.current;
    if (!el) return;
    const saved = getTabCache(cacheKey);
    if (saved) el.scrollTop = saved;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist scroll on scroll (rAF-throttled, no re-renders)
  useEffect(() => {
    const el = internalRef.current;
    if (!el) return;
    let rafId = null;
    const onScroll = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => { setTabCache(cacheKey, el.scrollTop); rafId = null; });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { el.removeEventListener("scroll", onScroll); if (rafId) cancelAnimationFrame(rafId); };
  }, [cacheKey]);

  const hasExpand  = !!renderExpanded;
  const hasActions = !!renderActions;

  const colCount =
    (checkboxes ? 1 : 0) +
    (hasExpand  ? 1 : 0) +
    columns.length +
    (hasActions ? 1 : 0);

  function toggleExpand(key, e) {
    e.stopPropagation();
    setExpandedKeys((prev) => {
      const s = new Set(prev);
      s.has(key) ? s.delete(key) : s.add(key);
      return s;
    });
  }

  function renderDataRows(items, startIdx) {
    return items.map((row, localIdx) => {
      const i        = startIdx + localIdx;
      const key      = row[rowKey] ?? i;
      const sel      = isSelected?.(row) ?? false;
      const checked  = isChecked?.(row)  ?? false;
      const checkDisabled = isCheckDisabled?.(row) ?? false;
      const expanded = expandedKeys.has(key);
      const zebra    = i % 2 === 0 ? "bg-white" : "bg-slate-50/50";
      const extra    = rowClassName?.(row, i) ?? "";

      return (
        <React.Fragment key={key}>
          <tr
            className={`border-b border-gray-100 text-[11px] uppercase transition-colors
              ${onRowClick && !checkDisabled ? "cursor-pointer" : ""}
              ${sel || checked
                ? "bg-[#C8E6D4] shadow-[inset_4px_0_0_0_#0B3B2E] font-medium"
                : `${zebra} hover:bg-[#EBF5EF]`}
              ${extra}`}
            onClick={onRowClick ? () => { if (!checkDisabled) onRowClick(row); } : undefined}
          >
            {checkboxes && (
              <td
                className="w-9 px-2 py-1.5 text-center border-r border-gray-100 shrink-0"
                onClick={(e) => { e.stopPropagation(); if (!checkDisabled) onCheckRow?.(row); }}
                title={checkDisabled ? "Not selectable" : undefined}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={checkDisabled}
                  onChange={() => {}}
                  className={checkDisabled ? "cursor-not-allowed opacity-30" : "cursor-pointer accent-[#0B3B2E]"}
                />
              </td>
            )}

            {hasExpand && (
              <td
                className="w-7 px-1 py-1.5 text-center border-r border-gray-100 text-slate-400"
                onClick={(e) => toggleExpand(key, e)}
              >
                {expanded
                  ? <FaChevronDown  size={8} className="inline" />
                  : <FaChevronRight size={8} className="inline" />}
              </td>
            )}

            {renderRow(row, i)}

            {hasActions && (
              <td
                className="px-2 py-1.5 text-right border-l border-gray-100 shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                {renderActions(row)}
              </td>
            )}
          </tr>

          {hasExpand && expanded && (
            <tr className="border-b border-slate-200 bg-slate-50/80">
              <td colSpan={colCount} className="px-4 py-3">
                {renderExpanded(row)}
              </td>
            </tr>
          )}
        </React.Fragment>
      );
    });
  }

  // Loading without blanking: last rows stay faded and inert under a progress bar while the next
  // page/filter loads; the spinner only shows when there is nothing to show yet (see useStaleRows).
  const { displayRows, stale, showSpinner: needSpinner, spinnerVisible } = useStaleRows(rows, loading, refreshing);

  const grouped = useMemo(
    () => (groupBy ? buildGroups(displayRows, groupBy) : null),
    [displayRows, groupBy],
  );

  return (
    <div ref={setRef} aria-busy={!!loading} className={`flex-1 min-h-0 overflow-auto ${className ?? ""}`}>
      <table
        className="w-full border-collapse text-xs"
        style={{ ...(minWidth ? { minWidth } : {}), ...(tableFixed ? { tableLayout: 'fixed' } : {}) }}
      >
        {/* ── Head ── */}
        <thead className={stickyHeader ? "sticky top-0 z-10 shadow-sm" : undefined}>
          <tr className="bg-[#0B3B2E] text-white">
            {checkboxes && (
              <th className="w-9 px-2 py-1.5 text-center border-r border-white/10">
                <input
                  type="checkbox"
                  checked={!!allChecked}
                  ref={(el) => { if (el) el.indeterminate = !!(someChecked && !allChecked); }}
                  onChange={onCheckAll ?? (() => {})}
                  className="cursor-pointer accent-white"
                />
              </th>
            )}
            {hasExpand && (
              <th className="w-16 px-2 py-1.5 text-[10px] font-black uppercase tracking-widest text-left whitespace-nowrap border-r border-white/10">Details</th>
            )}
            {columns.map((col, ci) => (
              <th
                key={ci}
                onClick={col.sortKey && onSort ? () => onSort(col.sortKey) : undefined}
                className={`px-3 py-1.5 text-[10px] font-black uppercase tracking-widest
                  border-r border-white/10 last:border-r-0 whitespace-nowrap
                  ${col.align === "right"  ? "text-right"  :
                    col.align === "center" ? "text-center" : "text-left"}
                  ${col.sortKey && onSort ? "cursor-pointer select-none hover:bg-white/10" : ""}
                  ${col.className ?? ""}`}
                style={col.width ? { width: col.width } : undefined}
              >
                {col.label}
                <SortIcon col={col} sortKey={sortKey} sortDir={sortDir} onSort={onSort} />
              </th>
            ))}
            {hasActions && (
              <th
                className="px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-right whitespace-nowrap"
                style={actionsWidth ? { width: actionsWidth } : undefined}
              >
                Actions
              </th>
            )}
          </tr>
          {stale && <TableProgressBar colSpan={colCount} />}
        </thead>

        {/* ── Body ── */}
        <tbody className={stale ? STALE_BODY_CLASS : undefined}>
          {needSpinner ? (
            <tr>
              <td colSpan={colCount} className="px-4 py-10 text-center">
                {/* same height either way, so the delayed spinner doesn't shift the layout */}
                <div className={`flex items-center justify-center gap-2 text-slate-400 ${spinnerVisible ? "" : "invisible"}`}>
                  <Spinner size="sm" />
                  <span className="text-xs font-semibold">Loading…</span>
                </div>
              </td>
            </tr>
          ) : displayRows.length === 0 ? (
            <tr>
              <td colSpan={colCount} className="px-4 py-12 text-center">
                <p className="text-xs font-semibold text-slate-400">{empty}</p>
              </td>
            </tr>
          ) : grouped ? (
            (() => {
              let idx = 0;
              return grouped.map(({ key, items }) => {
                const start = idx;
                idx += items.length;
                return (
                  <React.Fragment key={key}>
                    <tr>
                      <td colSpan={colCount} className="px-3 pt-2.5 pb-1 bg-white">
                        <div className="flex items-center gap-2.5">
                          <div className="h-4 w-1 rounded-full bg-[#FF8C00] shrink-0" />
                          <span className="text-[11px] font-black tracking-widest text-slate-800 uppercase">
                            {key}
                          </span>
                          <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-500 tabular-nums">
                            {items.length}
                          </span>
                        </div>
                        <div className="mt-1.5 h-px bg-gradient-to-r from-[#FF8C00]/50 via-orange-200/60 to-transparent" />
                      </td>
                    </tr>
                    {renderDataRows(items, start)}
                  </React.Fragment>
                );
              });
            })()
          ) : (
            renderDataRows(displayRows, 0)
          )}
        </tbody>

        {renderFooter && !loading && rows.length > 0 && (
          <tfoot className="sticky bottom-0 z-10 shadow-[0_-1px_3px_rgba(0,0,0,0.08)]">
            <tr className="bg-slate-100 border-t-2 border-slate-300 font-black">
              {checkboxes && <td className="border-r border-slate-200" />}
              {hasExpand && <td className="border-r border-slate-200" />}
              {renderFooter()}
              {hasActions && <td />}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}));

export default MilikTable;
