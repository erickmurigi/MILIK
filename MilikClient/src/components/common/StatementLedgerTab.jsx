/**
 * StatementLedgerTab
 * ───────────────────
 * Shared running-balance statement ledger (tenant, client, …): one toolbar line (neutral figure
 * chips → date range → presets → type filter), opening/closing balance rows, a thin-row
 * transaction table and a one-line footer. Milik UI standard: no coloured banners, status colour
 * only where it means something (the balance chip, the closing balance), square corners.
 *
 * Props:
 *  statementData       – { transactions, totalCharges, totalPayments,
 *                          operationalOutstanding, unappliedCredits, currentBalance }
 *                        Each transaction may carry `shortDescription` (shown in the row instead
 *                        of `description`, which stays the full text for print/export) and
 *                        `details` ([{ label, ref, amount }]) shown when the row is expanded.
 *  tenant, tenantLease – (tenant usage) drive the default "Monthly rent" chip
 *  extraKpi            – { label, value } — replaces the "Monthly rent" chip for other callers
 *  extraChips          – [{ label, value }] — more neutral chips after the totals (e.g. deposit held)
 *  typeOptions/typeMeta – type filter options and row badge meta ({ [type]: { label, cls } })
 *  onOpenAllocationTrace – fn({ kind, id }) — enables the per-row "Trace" button
 *  onOpenReceiptWorkspace – fn(receiptId?) — enables "Allocate now" on the unapplied-credit notice
 *  allocationTracePanel  – JSX from the parent (rendered as-is; the tenant page passes a drawer)
 *  belowTable            – JSX under the closing balance, inside the scroll area
 *  from/to/typeFilter, onFromChange/onToChange/onTypeFilterChange – controlled filter state
 *  refreshing          – rows render faded under a progress bar while a new range loads
 */

import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import AppSelect from "./AppSelect";
import { FaLink, FaChevronRight, FaChevronDown } from "react-icons/fa";
import { fmtDate } from "../../utils/dates";
import { useTerm } from "../../hooks/useTerm";
import { STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import TableProgressBar from "./TableProgressBar";

// ── Helpers ────────────────────────────────────────────────────────────────────
const formatInputDate = (d) => {
  if (!d) return "";
  const dt = new Date(d);
  if (isNaN(dt)) return "";
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
};

const money = (n) =>
  Math.abs(Number(n || 0)).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtMoney = (n) => `KES ${money(n)}`;

// Plain words, not Dr/Cr: owed by the account holder, or credit in their favour.
const drCr = (n) => (n > 0.005 ? " Owing" : n < -0.005 ? " Credit" : "");

const ALL_TIME_FROM = "2000-01-01";

// Neutral by default; colour only where the type means something (receipt in, notes adjust).
const DEFAULT_TYPE_META = {
  CHARGE:      { label: "Invoice",     cls: "border-slate-200 bg-slate-50 text-slate-600" },
  DEBIT_NOTE:  { label: "Debit note",  cls: "border-amber-200 bg-amber-50 text-amber-700" },
  CREDIT_NOTE: { label: "Credit note", cls: "border-sky-200 bg-sky-50 text-sky-700" },
  PAYMENT:     { label: "Receipt",     cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
};

const DEFAULT_TYPE_OPTIONS = [
  { value: "CHARGE",      label: "Invoices"     },
  { value: "DEBIT_NOTE",  label: "Debit Notes"  },
  { value: "CREDIT_NOTE", label: "Credit Notes" },
  { value: "PAYMENT",     label: "Receipts"     },
];

const now        = () => new Date();
const todayStr   = () => formatInputDate(now());
const monthStart = () => {
  const d = now();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};
const ytdStart = () => `${now().getFullYear()}-01-01`;
const ago3m    = () => {
  const d = now();
  d.setMonth(d.getMonth() - 3);
  return formatInputDate(d);
};

const Chip = ({ label, value, tone = "" }) => (
  <span className={`flex shrink-0 items-baseline gap-1.5 border px-1.5 py-0.5 ${tone || "border-slate-200 bg-white"}`}>
    <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
    <span className={`text-[11px] font-black tabular-nums ${tone ? "" : "text-slate-800"}`}>{value}</span>
  </span>
);

const Divider = () => <div className="mx-0.5 h-4 w-px shrink-0 bg-slate-200" />;

// ── Component ──────────────────────────────────────────────────────────────────
export default function StatementLedgerTab({
  statementData,
  tenant,
  tenantLease,
  extraKpi,
  extraChips = [],
  typeOptions = DEFAULT_TYPE_OPTIONS,
  typeMeta = DEFAULT_TYPE_META,
  onOpenAllocationTrace,
  onOpenReceiptWorkspace,
  allocationTracePanel,
  belowTable,
  from: fromProp,
  to: toProp,
  typeFilter: typeFilterProp,
  onFromChange,
  onToChange,
  onTypeFilterChange,
  refreshing = false,
}) {
  const termRent = useTerm("rent");

  // Fall back to local state when not controlled
  const [localFrom,       setLocalFrom]       = useState(ALL_TIME_FROM);
  const [localTo,         setLocalTo]         = useState(todayStr);
  const [localTypeFilter, setLocalTypeFilter] = useState("ALL");
  const [expanded,        setExpanded]        = useState(() => new Set());

  const from       = fromProp       !== undefined ? fromProp       : localFrom;
  const to         = toProp         !== undefined ? toProp         : localTo;
  const typeFilter = typeFilterProp  !== undefined ? typeFilterProp : localTypeFilter;
  const setFrom       = useCallback((v) => onFromChange       ? onFromChange(v)       : setLocalFrom(v),       [onFromChange]);
  const setTo         = useCallback((v) => onToChange         ? onToChange(v)         : setLocalTo(v),         [onToChange]);
  const setTypeFilter = useCallback((v) => onTypeFilterChange ? onTypeFilterChange(v) : setLocalTypeFilter(v), [onTypeFilterChange]);

  const toggleExpanded = useCallback((id) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  // ── Derived ────────────────────────────────────────────────────────────────
  const allTx = useMemo(() => statementData?.transactions || [], [statementData?.transactions]);

  const fromBoundary = useMemo(() => from ? new Date(`${from}T00:00:00`) : null, [from]);
  const toBoundary   = useMemo(() => to   ? new Date(`${to}T23:59:59`)   : null, [to]);

  // Balance brought forward (sum of transactions before the from-date)
  const bbf = useMemo(() =>
    fromBoundary
      ? allTx.filter((t) => new Date(t.date) < fromBoundary).reduce((s, t) => s + t.amount, 0)
      : 0,
    [allTx, fromBoundary]
  );
  const hasBbf = useMemo(() =>
    fromBoundary !== null && allTx.some((t) => new Date(t.date) < fromBoundary),
    [allTx, fromBoundary]
  );

  const visibleTx = useMemo(() =>
    allTx
      .filter((t) => typeFilter === "ALL" || t.type === typeFilter)
      .filter((t) => {
        const d = new Date(t.date);
        return (!fromBoundary || d >= fromBoundary) && (!toBoundary || d <= toBoundary);
      })
      .map((t) => ({ ...t, balance: t.balance + bbf })),
    [allTx, fromBoundary, toBoundary, typeFilter, bbf]
  );

  // Open on the latest activity + closing balance (ascending order kept so the running balance
  // reads forwards). Once per mount, so deliberate scrolling isn't undone.
  const tableScrollRef = useRef(null);
  const hasAutoScrolledRef = useRef(false);
  useEffect(() => {
    if (hasAutoScrolledRef.current || visibleTx.length === 0) return;
    const el = tableScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    hasAutoScrolledRef.current = true;
  }, [visibleTx]);

  const closingBalance = useMemo(() =>
    visibleTx.length > 0 ? visibleTx[visibleTx.length - 1].balance : hasBbf ? bbf : null,
    [visibleTx, hasBbf, bbf]
  );

  const debitTypes  = useMemo(() => new Set(["CHARGE", "DEBIT_NOTE"]),  []);
  const creditTypes = useMemo(() => new Set(["PAYMENT", "CREDIT_NOTE"]), []);

  const { periodDebits, periodCredits } = useMemo(() => ({
    periodDebits:  visibleTx.reduce((s, t) => debitTypes.has(t.type)  ? s + Math.abs(t.amount) : s, 0),
    periodCredits: visibleTx.reduce((s, t) => creditTypes.has(t.type) ? s + Math.abs(t.amount) : s, 0),
  }), [visibleTx, debitTypes, creditTypes]);

  // All-time position (not period-filtered)
  const netBalance   = statementData?.currentBalance ?? 0;
  const unapplied    = statementData?.unappliedCredits ?? 0;
  const isSettled    = Math.abs(netBalance) < 0.01;
  const isInCredit   = netBalance < -0.005;
  const hasUnapplied = unapplied > 0.005;

  const rent = tenantLease?.rentAmount || tenant?.rent || 0;

  const activePreset = useMemo(() => {
    const _today = todayStr();
    if (from === _today        && to === _today) return "Today";
    if (from === monthStart()  && to === _today) return "This Month";
    if (from === ago3m()       && to === _today) return "3 Months";
    if (from === ytdStart()    && to === _today) return "YTD";
    if (from === ALL_TIME_FROM && to === _today) return "All Time";
    return null;
  }, [from, to]);

  const isFiltered = useMemo(() => {
    const _today = todayStr();
    return from !== ALL_TIME_FROM || to !== _today || typeFilter !== "ALL";
  }, [from, to, typeFilter]);

  const presets = useMemo(() => {
    const _today = todayStr();
    return [
      { label: "Today",      fn: () => { setFrom(_today);        setTo(_today); } },
      { label: "This Month", fn: () => { setFrom(monthStart());  setTo(_today); } },
      { label: "3 Months",   fn: () => { setFrom(ago3m());       setTo(_today); } },
      { label: "YTD",        fn: () => { setFrom(ytdStart());    setTo(_today); } },
      { label: "All Time",   fn: () => { setFrom(ALL_TIME_FROM); setTo(_today); } },
    ];
  }, [setFrom, setTo]);

  // Balance is the one coloured chip: it carries the account's status.
  const balanceChip = isSettled
    ? { value: "Settled", tone: "border-emerald-200 bg-emerald-50 text-emerald-700" }
    : isInCredit
    ? { value: `${fmtMoney(netBalance)} Credit`, tone: "border-emerald-200 bg-emerald-50 text-emerald-700" }
    : { value: `${fmtMoney(netBalance)} Owing`, tone: "border-red-200 bg-red-50 text-red-700" };

  const chips = [
    extraKpi ? { label: extraKpi.label, value: extraKpi.value } : { label: `Monthly ${termRent}`, value: fmtMoney(rent) },
    { label: "Invoiced", value: fmtMoney(statementData?.totalCharges || 0) },
    { label: "Received", value: fmtMoney(statementData?.totalPayments || 0) },
    ...extraChips,
  ];

  const balColorClosing = (n) => (n > 0.005 ? "text-red-700" : n < -0.005 ? "text-emerald-700" : "text-slate-500");

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden border border-slate-200 bg-white">

      {/* ── Toolbar: figures → dates → presets → type ───────────────────────── */}
      <div className="flex-none border-b border-slate-200 bg-white">
        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto overflow-y-hidden px-3 py-1.5">
          <Chip label="Balance" value={balanceChip.value} tone={balanceChip.tone} />
          {chips.map((c) => <Chip key={c.label} label={c.label} value={c.value} />)}

          <Divider />

          {/* "All time" has no real start date, so the from-box shows empty instead of 01/01/2000 */}
          <input
            type="date"
            value={from === ALL_TIME_FROM ? "" : from}
            onChange={(e) => setFrom(e.target.value || ALL_TIME_FROM)}
            aria-label="From date"
            className="h-7 w-[118px] shrink-0 border border-slate-300 px-2 text-xs text-slate-700 focus:border-[#0B3B2E] focus:outline-none"
          />
          <span className="text-[10px] font-bold text-slate-400">to</span>
          <input
            type="date" value={to} onChange={(e) => setTo(e.target.value)}
            aria-label="To date"
            className="h-7 w-[118px] shrink-0 border border-slate-300 px-2 text-xs text-slate-700 focus:border-[#0B3B2E] focus:outline-none"
          />

          <div className="flex shrink-0">
            {presets.map(({ label, fn }, i) => (
              <button key={label} type="button" onClick={fn}
                className={`h-7 shrink-0 border px-2.5 text-[10px] font-bold transition-colors ${i > 0 ? "-ml-px" : ""} ${
                  activePreset === label
                    ? "relative z-10 border-[#0B3B2E] bg-[#0B3B2E] text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:text-[#0B3B2E]"
                }`}
              >{label}</button>
            ))}
          </div>

          <Divider />

          <div className="w-36 shrink-0">
            <AppSelect
              value={typeFilter === "ALL" ? null : typeFilter}
              onChange={(v) => setTypeFilter(v ?? "ALL")}
              options={typeOptions}
              placeholder="All types"
              clearable
              size="sm"
            />
          </div>

          {isFiltered && (
            <button
              type="button"
              onClick={() => { setFrom(ALL_TIME_FROM); setTo(todayStr()); setTypeFilter("ALL"); }}
              className="h-7 shrink-0 border border-slate-300 bg-white px-2.5 text-[10px] font-bold text-slate-600 hover:bg-slate-50"
            >Reset</button>
          )}
        </div>

        {/* Unapplied credit — a genuine "needs action" state, so it keeps its amber */}
        {hasUnapplied && (
          <div className="flex items-center justify-between gap-3 border-t border-amber-200 bg-amber-50 px-3 py-1.5">
            <p className="text-[11px] font-semibold text-amber-900">
              <strong>{fmtMoney(unapplied)}</strong> received but not yet allocated to any invoice. It reduces the balance but isn't linked to a charge.
            </p>
            {onOpenReceiptWorkspace && (
              <button
                type="button"
                onClick={() => onOpenReceiptWorkspace?.()}
                className="h-7 shrink-0 border border-amber-300 bg-white px-2.5 text-[10px] font-black text-amber-800 hover:bg-amber-100"
              >Allocate now</button>
            )}
          </div>
        )}
      </div>

      {/* ── Statement table ──────────────────────────────────────────────────── */}
      <div ref={tableScrollRef} className="min-h-0 flex-1 overflow-auto">
        <table className="min-w-full border-collapse text-[11px]">
          <colgroup>
            <col style={{ width: "10%" }} />
            <col style={{ width: "42%" }} />
            <col style={{ width: "9%" }} />
            <col style={{ width: "13%" }} />
            <col style={{ width: "13%" }} />
            <col style={{ width: "13%" }} />
          </colgroup>
          <thead className="sticky top-0 z-10">
            <tr className="bg-[#0B3B2E]">
              {[
                { label: "Date",        align: "left"  },
                { label: "Description", align: "left"  },
                { label: "Type",        align: "left"  },
                { label: "Charges",     align: "right" },
                { label: "Payments",    align: "right" },
                { label: "Balance",     align: "right" },
              ].map(({ label, align }) => (
                <th key={label} className={`px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-white text-${align} whitespace-nowrap`}>
                  {label}
                </th>
              ))}
            </tr>
            {refreshing && <TableProgressBar colSpan={6} />}
          </thead>
          <tbody className={refreshing ? STALE_BODY_CLASS : undefined}>

            {hasBbf && (
              <tr className="border-b border-slate-200 bg-slate-50">
                <td className="px-3 py-1.5 text-slate-400">—</td>
                <td className="px-3 py-1.5 font-bold text-slate-700" colSpan={4}>
                  Opening balance <span className="ml-1.5 font-normal text-slate-500">· brought forward to {fmtDate(from)}</span>
                </td>
                <td className="px-3 py-1.5 text-right font-bold tabular-nums text-slate-700">{fmtMoney(bbf)}{drCr(bbf)}</td>
              </tr>
            )}

            {visibleTx.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-14 text-center">
                  <p className="text-sm font-bold text-slate-600">
                    {allTx.length === 0 ? "No transactions yet" : "No transactions match this filter"}
                  </p>
                  <p className="mt-1 text-[12px] text-slate-500">
                    {typeFilter !== "ALL"
                      ? `No ${typeMeta[typeFilter]?.label ?? typeFilter} entries in this period. Clear the type filter to see everything.`
                      : allTx.length === 0
                      ? "Invoices and receipts appear here once they are created."
                      : "Widen the date range, or click All Time."}
                  </p>
                </td>
              </tr>
            )}

            {visibleTx.map((tx, idx) => {
              const isDebit  = debitTypes.has(tx.type);
              const isCredit = creditTypes.has(tx.type);
              const meta     = typeMeta[tx.type] || { label: tx.type, cls: "border-slate-200 bg-slate-50 text-slate-600" };
              const canTrace = !!onOpenAllocationTrace && ["invoice", "receipt", "note"].includes(String(tx.sourceKind || ""));
              const details  = Array.isArray(tx.details) ? tx.details : [];
              const canExpand = details.length > 0;
              const isOpen   = canExpand && expanded.has(tx.id);
              const text     = tx.shortDescription || tx.description;

              return (
                <React.Fragment key={tx.id}>
                  <tr
                    onClick={canExpand ? () => toggleExpanded(tx.id) : undefined}
                    className={`group border-b border-slate-100 ${idx % 2 === 0 ? "bg-white" : "bg-slate-50/50"} hover:bg-[#EBF5EF] ${canExpand ? "cursor-pointer" : ""} ${isOpen ? "bg-[#EBF5EF]" : ""}`}
                  >
                    <td className="whitespace-nowrap px-3 py-1.5 text-slate-600">{fmtDate(tx.date)}</td>

                    <td className="max-w-0 px-3 py-1.5" title={tx.description}>
                      <div className="flex items-center gap-1.5">
                        {canExpand
                          ? (isOpen ? <FaChevronDown size={8} className="shrink-0 text-slate-400" /> : <FaChevronRight size={8} className="shrink-0 text-slate-400" />)
                          : null}
                        <span className="truncate font-semibold text-slate-900">{text}</span>
                        {tx.transactionCode && !String(text || "").includes(tx.transactionCode) && <span className="shrink-0 font-normal text-slate-500">· {tx.transactionCode}</span>}
                        {canTrace && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenAllocationTrace?.({ kind: tx.sourceKind === "receipt" ? "receipt" : "invoice", id: tx.sourceId });
                            }}
                            title="Show how this was allocated"
                            className="ml-auto inline-flex shrink-0 items-center gap-1 border border-slate-200 bg-white px-1.5 py-0.5 text-[9px] font-bold text-slate-500 opacity-0 transition group-hover:opacity-100 hover:border-[#0B3B2E] hover:text-[#0B3B2E] focus:opacity-100"
                          >
                            <FaLink size={7} /> Trace
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="px-3 py-1.5">
                      <span className={`inline-flex items-center border px-1.5 py-px text-[9.5px] font-bold ${meta.cls}`}>
                        {meta.label}
                      </span>
                    </td>

                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                      {isDebit ? <span className="font-semibold text-slate-900">{money(tx.amount)}</span> : <span className="text-slate-300">—</span>}
                    </td>

                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                      {isCredit ? <span className="font-semibold text-emerald-700">{money(tx.amount)}</span> : <span className="text-slate-300">—</span>}
                    </td>

                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-semibold tabular-nums text-slate-700">
                      {money(tx.balance)}<span className="ml-1 text-[10px] font-semibold text-slate-500">{drCr(tx.balance).trim()}</span>
                    </td>
                  </tr>

                  {isOpen && (
                    <tr className="border-b border-slate-100 bg-[#F6FAF8]">
                      <td />
                      <td colSpan={5} className="px-3 pb-2 pt-1">
                        <table className="w-full max-w-xl text-[11px]">
                          <tbody>
                            {details.map((d, i) => (
                              <tr key={`${tx.id}-d${i}`} className="border-b border-slate-100 last:border-0">
                                <td className="py-1 pr-3 text-slate-700">{d.label}</td>
                                <td className="py-1 pr-3 text-slate-500">{d.ref || ""}</td>
                                <td className="py-1 text-right font-semibold tabular-nums text-slate-800">{money(d.amount)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}

            {closingBalance !== null && visibleTx.length > 0 && (
              <tr className="border-t-2 border-slate-300 bg-slate-50">
                <td className="px-3 py-1.5 text-slate-400">—</td>
                <td className="px-3 py-1.5 font-black uppercase tracking-wide text-slate-800" colSpan={4}>Closing balance</td>
                <td className={`px-3 py-1.5 text-right text-[12px] font-black tabular-nums ${balColorClosing(closingBalance)}`}>
                  {fmtMoney(closingBalance)}{drCr(closingBalance)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {belowTable}
      </div>

      {/* ── Footer: count, plus period totals when filtered (all-time totals live in the chips) ── */}
      <div className="flex-none border-t border-slate-200 bg-slate-50 px-3 py-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 text-[11px] text-slate-500">
          <span>
            <strong className="text-slate-700">{visibleTx.length}</strong> transaction{visibleTx.length !== 1 ? "s" : ""}
            {isFiltered && <span className="ml-1 text-slate-400">in this filter</span>}
          </span>
          {isFiltered && (periodDebits > 0 || periodCredits > 0) && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-0.5 font-semibold">
              {hasBbf && <span>Opening <strong className="text-slate-700 tabular-nums">{fmtMoney(bbf)}{drCr(bbf)}</strong></span>}
              <span>Charges <strong className="text-slate-700 tabular-nums">{fmtMoney(periodDebits)}</strong></span>
              <span>Payments <strong className="text-emerald-700 tabular-nums">{fmtMoney(periodCredits)}</strong></span>
              {closingBalance !== null && (
                <span>Closing <strong className={`tabular-nums ${balColorClosing(closingBalance)}`}>{fmtMoney(closingBalance)}{drCr(closingBalance)}</strong></span>
              )}
            </div>
          )}
        </div>
      </div>

      {allocationTracePanel}
    </div>
  );
}
