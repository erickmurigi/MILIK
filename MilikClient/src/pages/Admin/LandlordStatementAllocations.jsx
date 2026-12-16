import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { FaCalendarAlt, FaDownload, FaExchangeAlt, FaExternalLinkAlt, FaHistory, FaList, FaPrint, FaRedoAlt, FaSyncAlt } from "react-icons/fa";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import PaginationBar from "../../components/PaginationBar";
import ReceiptAllocationWorkspace from "../../components/Receipts/ReceiptAllocationWorkspace";
import AppSelect from "../../components/common/AppSelect";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import Modal from "../../components/common/Modal";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { useEntityCache } from "../../hooks/useEntityCache";
import { useTabState } from "../../hooks/useTabState";
import { getProperties } from "../../redux/propertyRedux";
import { selectAllProperties, selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import { fmtDate, localISODate, todayISO } from "../../utils/dates";
import { printTabularList } from "../../utils/printKit";
import { adminRequests } from "../../utils/requestMethods";
import { buildTenantGroups, describeChange, fmtAmount, fmtMonth, sumRows, TYPE_OPTIONS, typeOf } from "../../utils/statementAllocationRows";

const API = "/admin/statement-allocations";
const TAB = "/landlord/statement-allocations";
const errorText = (e, fallback) => e?.response?.data?.message || e?.response?.data?.error || fallback;

const TONES = {
  good: "border-emerald-200 bg-emerald-50 text-emerald-700",
  warn: "border-amber-200 bg-amber-50 text-amber-800",
  bad: "border-red-200 bg-red-50 text-red-700",
  muted: "border-slate-200 bg-slate-50 text-slate-600",
};
const Tag = ({ tone, children, title }) => (
  <span title={title} className={`inline-block max-w-full truncate border px-1.5 align-middle text-[10px] font-bold normal-case leading-4 ${TONES[tone]}`}>{children}</span>
);

const td = "truncate border-r border-gray-100 px-3 py-1.5 normal-case";
const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const fieldClass = "w-full border border-slate-300 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";

const COLUMNS = [
  { label: "Type", width: "8%" },
  { label: "Date", width: "8%" },
  { label: "Number", width: "8%" },
  { label: "Description" },
  { label: "Reference", width: "10%" },
  { label: "Statement", width: "8%" },
  { label: "Billed", width: "7%", align: "right" },
  { label: "Paid", width: "7%", align: "right" },
  { label: "Status", width: "12%" },
];
const HISTORY_COLUMNS = [
  { label: "Date", width: "9%" },
  { label: "Done by", width: "13%" },
  { label: "Action", width: "12%" },
  { label: "Record", width: "9%" },
  { label: "What changed" },
  { label: "Reason", width: "24%" },
];
const ACTION_LABEL = { booking_date_adjusted: "Date or narration", payment_reallocated: "Reallocated", prepayment_recognized: "Advance used" };
const PRINT_COLUMNS = [
  { label: "Type", value: (r) => r.typeLabel },
  { label: "Date", value: (r) => fmtDate(r.date) },
  { label: "Number", value: (r) => r.number || "-" },
  { label: "Description", value: (r) => r.details || "-" },
  { label: "Reference", value: (r) => r.reference || "-" },
  { label: "Statement", value: (r) => fmtMonth(r.statementDate) },
  { label: "Billed", align: "right", value: (r) => (r.billed ? fmtAmount(r.billed) : "-") },
  { label: "Paid", align: "right", bold: true, value: (r) => (r.paid ? fmtAmount(r.paid) : "-") },
  { label: "Status", value: (r) => r.status.label },
];
const balanceText = (balance) => (balance == null ? "" : balance > 0 ? `Owes ${fmtAmount(balance)}` : balance < 0 ? `Credit ${fmtAmount(-balance)}` : "Settled");
const dash = <span className="text-slate-300">—</span>;

const renderRow = (row) => {
  const struck = row.closed || row.notCounted ? "line-through" : "";
  return (
    <>
      <td className={`${td} font-semibold text-slate-900`}>{row.typeLabel}</td>
      <td className={`${td} text-slate-600`}>{fmtDate(row.date)}</td>
      <td className={`${td} font-bold text-slate-900`} title={row.number}>{row.number || dash}</td>
      <td className={`${td} text-slate-700`} title={row.details}>{row.details || dash}</td>
      <td className={`${td} text-slate-500`} title={row.reference}>{row.reference || dash}</td>
      <td className={`${td} text-slate-600`} title={`Counted on ${fmtDate(row.statementDate)}`}>
        {row.movedMonth ? <Tag tone="warn">{fmtMonth(row.statementDate)}</Tag> : fmtMonth(row.statementDate)}
      </td>
      <td className={`${td} text-right font-bold tabular-nums text-slate-900 ${struck}`}>{row.billed ? fmtAmount(row.billed) : dash}</td>
      <td className={`${td} text-right font-bold tabular-nums text-emerald-700 ${struck}`}>{row.paid ? fmtAmount(row.paid) : dash}</td>
      <td className="truncate px-3 py-0"><Tag tone={row.status.tone} title={row.status.label}>{row.status.label}</Tag></td>
    </>
  );
};

// Opened row: what a receipt was used for, or which receipts paid a bill.
const renderExpanded = (row) => {
  const lines = row.splits.length
    ? row.splits.map((s) => ({
        key: s.key, name: s.billNumber || "Held", amount: s.amount,
        detail: [...new Set([s.label, s.description].filter(Boolean))].join(" · "),
        note: !s.billId ? "" : Number(s.balanceAfter) > 0 ? `${fmtAmount(s.balanceAfter)} still owed on it` : "Cleared the bill",
      }))
    : row.paidBy.map((p) => ({ key: p.key, name: p.receiptNumber, amount: p.amount, detail: fmtDate(p.date), note: "" }));
  if (!lines.length) {
    return <p className="text-[11px] normal-case text-slate-500">{row.billed ? "No receipt in this list has paid this bill." : "Nothing more to show."}</p>;
  }
  return (
    <div className="max-w-3xl border border-slate-200 bg-white text-[11px] normal-case">
      <p className="border-b border-slate-200 bg-slate-50 px-3 py-1 text-[10px] font-black uppercase tracking-wide text-slate-700">{row.splits.length ? "Used for" : "Paid by"}</p>
      {lines.map((line) => (
        <div key={line.key} className="flex items-center gap-3 border-b border-slate-100 px-3 py-1.5 last:border-0">
          <span className="min-w-0 flex-1 truncate"><b className="text-slate-900">{line.name}</b><span className="text-slate-500"> · {line.detail}</span></span>
          <span className="shrink-0 text-slate-500">{line.note}</span>
          <span className="w-24 shrink-0 text-right font-bold tabular-nums text-slate-900">{fmtAmount(line.amount)}</span>
        </div>
      ))}
    </div>
  );
};

const renderHistoryRow = (log) => {
  const change = describeChange(log, fmtDate);
  const who = [log.actor?.surname, log.actor?.otherNames].filter(Boolean).join(" ") || log.actorName || log.actor?.email || "System";
  const reason = log.action === "prepayment_recognized" ? "Applied automatically" : log.metadata?.reason || "—";
  return (
    <>
      <td className={`${td} text-slate-600`}>{fmtDate(log.createdAt)}</td>
      <td className={`${td} font-semibold text-slate-900`} title={who}>{who}</td>
      <td className={`${td} text-slate-700`}>{ACTION_LABEL[log.action] || log.action}</td>
      <td className={`${td} font-bold text-slate-900`}>{log.targetName || dash}</td>
      <td className={`${td} text-slate-700`} title={change}>{change || dash}</td>
      <td className="truncate px-3 py-1.5 normal-case text-slate-600" title={reason}>{reason}</td>
    </>
  );
};

function EditStatementModal({ row, businessId, onClose, onSaved }) {
  const { tx } = row;
  const originalDate = localISODate(row.statementDate);
  const [date, setDate] = useState(originalDate);
  const [narration, setNarration] = useState(tx.description || "");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const dateChanged = Boolean(date) && date !== originalDate;
  const narrationChanged = narration.trim() !== String(tx.description || "").trim();
  const monthChanged = dateChanged && fmtMonth(date) !== fmtMonth(originalDate);
  const farOff = dateChanged && Math.abs(new Date(date) - new Date(originalDate)) > 3 * 365 * 864e5;
  const canSave = (dateChanged || narrationChanged) && Boolean(reason.trim()) && !saving;

  const save = async (e) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    try {
      await adminRequests.patch(`${API}/booking-date`, {
        type: tx.type, id: tx._id, business: businessId, reason: reason.trim(),
        bookingDate: dateChanged ? date : undefined,
        narration: narrationChanged ? narration.trim() : undefined,
      });
      toast.success(monthChanged ? `${row.number} moved to ${fmtMonth(date)}. Redo the landlord statements for both months to show it.` : `${row.number} updated.`);
      onSaved();
    } catch (err) {
      toast.error(errorText(err, "Couldn't save the change"));
      setSaving(false);
    }
  };

  return (
    <Modal
      size="sm"
      title={`Edit ${row.number}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" onClick={onClose} className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="submit" form="edit-statement-form" disabled={!canSave} className="h-8 bg-[#0B3B2E] px-4 text-xs font-black text-white hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60">{saving ? "Saving…" : "Save"}</button>
        </>
      )}
    >
      <form id="edit-statement-form" onSubmit={save} className="space-y-3">
        <p className="text-[11px] text-slate-600">{[row.typeLabel, tx.tenantName, tx.unitNumber, `KES ${fmtAmount(tx.amount)}`, fmtDate(row.date)].filter(Boolean).join(" · ")}</p>
        <div>
          <label htmlFor="statement-date" className={labelClass}>Statement date</label>
          <input id="statement-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${fieldClass} h-7`} />
          <p className={`mt-1 text-[11px] ${monthChanged ? "font-semibold text-amber-800" : "text-slate-500"}`}>
            {farOff ? "This is more than 3 years away, check the year. " : ""}
            {monthChanged ? `Moves from the ${fmtMonth(originalDate)} landlord statement to ${fmtMonth(date)}.` : `Counts on the ${fmtMonth(date || originalDate)} landlord statement.`}
          </p>
        </div>
        <div>
          <label htmlFor="statement-narration" className={labelClass}>Narration</label>
          <input id="statement-narration" value={narration} onChange={(e) => setNarration(e.target.value)} className={`${fieldClass} h-7`} />
        </div>
        <div>
          <label htmlFor="statement-reason" className={labelClass}>Reason<span className="ml-0.5 font-black text-red-600">*</span></label>
          <textarea id="statement-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this changing?" className={`${fieldClass} resize-none py-1.5`} />
        </div>
      </form>
    </Modal>
  );
}

export default function LandlordStatementAllocations() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const currentUser = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const properties = useSelector(selectAllProperties);
  const isMilikAdmin = Boolean(currentUser?.isSystemAdmin || currentUser?.superAdminAccess);
  const businessId = currentCompany?._id;
  const { propertiesLoaded } = useEntityCache(businessId);

  const [view, setView] = useTabState(`${TAB}:view`, "list");
  const [type, setType] = useTabState(`${TAB}:type`, "all");
  const [property, setProperty] = useTabState(`${TAB}:property`, "");
  const [tenantId, setTenantId] = useTabState(`${TAB}:tenantId`, "");
  const [search, setSearch] = useTabState(`${TAB}:search`, "");
  const [dateFrom, setDateFrom] = useTabState(`${TAB}:dateFrom`, "");
  const [dateTo, setDateTo] = useTabState(`${TAB}:dateTo`, "");
  const [showReversed, setShowReversed] = useTabState(`${TAB}:showReversed`, false);
  const [result, setResult] = useTabState(`${TAB}:result`, null); // { rows, truncated, limit }
  const [page, setPage] = useTabState(`${TAB}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${TAB}:pageSize`, 50);
  const [history, setHistory] = useTabState(`${TAB}:historyPage`, { rows: [], total: 0, page: 1 });

  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [tenants, setTenants] = useState(null);
  const [expanded, setExpanded] = useState(new Set());
  const [editRow, setEditRow] = useState(null);
  const [allocateRow, setAllocateRow] = useState(null);
  const [recalculating, setRecalculating] = useState("");
  const requestRef = useRef(0);

  const searchTerm = useDebounce(search.trim(), 400);
  const hasFilter = Boolean(property || tenantId || searchTerm || dateFrom || dateTo);

  useEffect(() => {
    if (businessId && !propertiesLoaded) dispatch(getProperties({ business: businessId }));
  }, [businessId, propertiesLoaded, dispatch]);

  useEffect(() => {
    if (!businessId || !isMilikAdmin) return undefined;
    let cancelled = false;
    adminRequests.get("/tenants", { params: { business: businessId, limit: 2000, ...(property ? { property } : {}) } })
      .then(({ data }) => {
        if (cancelled) return;
        const list = data?.data || [];
        setTenants(list);
        // a tenant of another property can't stay chosen
        setTenantId((current) => (current && !list.some((t) => String(t._id) === String(current)) ? "" : current));
      })
      .catch(() => { if (!cancelled) setTenants([]); });
    return () => { cancelled = true; };
  }, [businessId, property, isMilikAdmin, setTenantId]);

  const tenantOptions = useMemo(() => (tenants || [])
    .map((t) => {
      const left = Boolean(t.terminatedAt) || /terminated|inactive|moved.?out|closed/i.test(String(t.status || ""));
      return { value: t._id, left, label: [t.name || "Unknown", t.unit?.unitNumber, t.tenantCode, left ? "left" : ""].filter(Boolean).join(" · ") };
    })
    .sort((a, b) => a.left - b.left || a.label.localeCompare(b.label)), [tenants]);

  const loadList = useCallback(async () => {
    const request = ++requestRef.current; // only the newest search may fill the list
    if (!businessId || !hasFilter) { setResult(null); setLoading(false); return; }
    setLoading(true);
    try {
      const { data } = await adminRequests.get(`${API}/search`, { params: { business: businessId, property, tenantId, search: searchTerm, dateFrom, dateTo } });
      if (request === requestRef.current) setResult({ rows: data.data || [], truncated: data.truncated, limit: data.limitPerType });
    } catch (err) {
      if (request === requestRef.current) toast.error(errorText(err, "Couldn't load the transactions"));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [businessId, hasFilter, property, tenantId, searchTerm, dateFrom, dateTo, setResult]);

  // Filters apply themselves. Coming back to the tab shows the remembered list as it was.
  useEffect(() => {
    if (isMilikAdmin && hasFilter && !result) loadList();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useChangeEffect(() => { loadList(); setPage(1); }, [businessId, property, tenantId, searchTerm, dateFrom, dateTo]);
  useChangeEffect(() => { setPage(1); }, [type, showReversed, pageSize]);

  const loadHistory = useCallback(async (nextPage = 1) => {
    if (!businessId) return;
    setHistoryLoading(true);
    try {
      const { data } = await adminRequests.get(`${API}/history`, { params: { business: businessId, page: nextPage } });
      setHistory({ rows: data.data || [], total: data.total || 0, page: nextPage });
    } catch (err) {
      toast.error(errorText(err, "Couldn't load the history"));
    } finally {
      setHistoryLoading(false);
    }
  }, [businessId, setHistory]);
  useEffect(() => { if (isMilikAdmin && view === "history") loadHistory(1); }, [view, isMilikAdmin, loadHistory]);

  const groups = useMemo(() => buildTenantGroups(result?.rows, { type, showReversed }), [result, type, showReversed]);
  const groupByKey = useMemo(() => new Map(groups.map((g) => [g.key, g])), [groups]);
  const pages = Math.max(1, Math.ceil(groups.length / pageSize));
  const currentPage = Math.min(page, pages);
  const rows = useMemo(() => groups.slice((currentPage - 1) * pageSize, currentPage * pageSize).flatMap((g) => g.rows), [groups, currentPage, pageSize]);
  const allRows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const totals = useMemo(() => sumRows(allRows), [allRows]);
  const typeOptions = useMemo(() => {
    const found = new Set((result?.rows || []).map(typeOf));
    return TYPE_OPTIONS.filter((o) => o.value === "all" || o.value === type || !result || found.has(o.value));
  }, [result, type]);

  const recalculate = useCallback(async (group) => {
    setRecalculating(group.key);
    try {
      await adminRequests.post(`${API}/recompute`, { tenantId: group.tenantId, business: businessId });
      toast.success(`${group.tenantName}'s balances recalculated.`);
      await loadList();
    } catch (err) {
      toast.error(errorText(err, "Couldn't recalculate the balances"));
    } finally {
      setRecalculating("");
    }
  }, [businessId, loadList]);

  const renderGroup = useCallback((items, key) => {
    const group = groupByKey.get(key);
    if (!group) return null;
    const busy = recalculating === key;
    const linkClass = "inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-[#0B3B2E] hover:underline disabled:opacity-50";
    return (
      <>
        <span className="truncate text-[12px] font-black text-slate-900">
          {group.tenantName}
          <span className="font-semibold text-slate-500">{[group.unitNumber, group.propertyName].filter((t) => t && t !== "-").map((t) => ` · ${t}`).join("")}</span>
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {group.tenantId && (
            <>
              <button type="button" disabled={busy} onClick={() => recalculate(group)} title="Work out this tenant's bill balances again from their receipts" className={linkClass}>
                <FaSyncAlt size={9} className={busy ? "animate-spin" : ""} /> Recalculate
              </button>
              <button type="button" onClick={() => navigate(`/tenant/${group.tenantId}/statement`)} className={linkClass}><FaExternalLinkAlt size={9} /> Tenant statement</button>
            </>
          )}
          {group.balance != null && <Tag tone={group.balance > 0 ? "bad" : group.balance < 0 ? "good" : "muted"} title="The tenant's balance today">{balanceText(group.balance)}</Tag>}
        </div>
      </>
    );
  }, [groupByKey, navigate, recalculate, recalculating]);

  const renderActions = useCallback((row) => {
    if (row.closed || row.notCounted) return null;
    const iconClass = "p-0.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900";
    return (
      <div className="flex justify-end gap-2">
        {row.tx.receipt && <button type="button" onClick={() => setAllocateRow(row)} title="Reallocate" aria-label={`Reallocate ${row.number}`} className={iconClass}><FaExchangeAlt size={12} /></button>}
        <button type="button" onClick={() => setEditRow(row)} title="Edit statement date or narration" aria-label={`Edit ${row.number}`} className={iconClass}><FaCalendarAlt size={12} /></button>
      </div>
    );
  }, []);

  const toggleRow = useCallback((row) => setExpanded((prev) => {
    const next = new Set(prev);
    if (!next.delete(row.key)) next.add(row.key);
    return next;
  }), []);

  const renderFooter = useCallback(() => (
    <>
      <td colSpan={6} className="px-3 py-1.5 text-right text-[11px] text-slate-700">Total · {groups.length} {groups.length === 1 ? "tenant" : "tenants"}</td>
      <td className="px-3 py-1.5 text-right text-[11px] tabular-nums text-slate-900">{fmtAmount(totals.billed)}</td>
      <td className="px-3 py-1.5 text-right text-[11px] tabular-nums text-emerald-700">{fmtAmount(totals.paid)}</td>
      <td />
    </>
  ), [groups.length, totals]);

  const printList = () => {
    const printed = printTabularList({
      title: "Statement Allocations",
      subtitle: `${groups.length} tenant${groups.length === 1 ? "" : "s"} · ${allRows.length} transaction${allRows.length === 1 ? "" : "s"}`,
      company: currentCompany,
      summaryItems: [["Total Billed", `KES ${fmtAmount(totals.billed)}`], ["Total Paid", `KES ${fmtAmount(totals.paid)}`]],
      sections: groups.map((group) => {
        const sum = sumRows(group.rows);
        return {
          heading: [group.tenantName, group.unitNumber, group.propertyName, balanceText(group.balance)].filter((t) => t && t !== "-").join(" · "),
          columns: PRINT_COLUMNS,
          rows: group.rows,
          totalsRow: ["", "", "", "", "", "Totals", fmtAmount(sum.billed), fmtAmount(sum.paid), ""],
        };
      }),
    });
    if (!printed) toast.error("Pop-up blocked. Allow pop-ups for this site to print.");
  };

  const exportCsv = () => {
    const lines = [
      ["Tenant", "Unit", "Property", ...PRINT_COLUMNS.map((c) => c.label)],
      ...groups.flatMap((g) => g.rows.map((r) => [g.tenantName, g.unitNumber, g.propertyName, ...PRINT_COLUMNS.map((c) => c.value(r))])),
    ];
    const csv = lines.map((line) => line.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `statement-allocations-${todayISO()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!isMilikAdmin) {
    return (
      <DashboardLayout>
        <p className="p-12 text-center text-sm font-bold text-slate-500">Milik Admin access required</p>
      </DashboardLayout>
    );
  }

  const inHistory = view === "history";
  const resetFilters = () => {
    setProperty(""); setTenantId(""); setSearch(""); setDateFrom(""); setDateTo(""); setType("all"); setShowReversed(false);
  };

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
        <ListToolbar>
          {!inHistory && (
            <>
              <AppSelect compact clearable searchable className="w-40 shrink-0" placeholder="All properties" value={property} onChange={(v) => setProperty(v ?? "")} options={properties.map((p) => ({ value: p._id, label: p.propertyName }))} />
              <AppSelect compact clearable searchable className="w-52 shrink-0" placeholder={tenants ? "All tenants" : "Loading tenants…"} value={tenantId} onChange={(v) => setTenantId(v ?? "")} options={tenantOptions} emptyMessage="No tenant found" />
              <ListToolbar.Input type="text" aria-label="Search" placeholder="Receipt, bill, reference or tenant" width="w-48" value={search} onChange={(e) => setSearch(e.target.value)} />
              <ListToolbar.Input type="date" aria-label="From date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
              <ListToolbar.Input type="date" aria-label="To date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
              <AppSelect compact className="w-28 shrink-0" value={type} onChange={(v) => setType(v ?? "all")} options={typeOptions} />
              <label className="flex shrink-0 cursor-pointer select-none items-center gap-1 px-1 text-[10px] font-semibold text-slate-600">
                <input type="checkbox" checked={showReversed} onChange={(e) => setShowReversed(e.target.checked)} className="h-3 w-3 accent-[#0B3B2E]" /> Show reversed
              </label>
              <ListToolbar.Button variant="outline" onClick={resetFilters} disabled={!hasFilter && !search && type === "all" && !showReversed}>Reset</ListToolbar.Button>
              <ListToolbar.Divider />
            </>
          )}
          <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={() => (inHistory ? loadHistory(history.page) : loadList())} disabled={inHistory ? historyLoading : loading || !hasFilter}>Refresh</ListToolbar.Button>
          {!inHistory && (
            <>
              <ListToolbar.Button icon={FaPrint} variant="outline" onClick={printList} disabled={!allRows.length}>Print</ListToolbar.Button>
              <ListToolbar.Button icon={FaDownload} variant="outline" onClick={exportCsv} disabled={!allRows.length}>Export</ListToolbar.Button>
            </>
          )}
          <ListToolbar.Divider />
          <ListToolbar.Button icon={inHistory ? FaList : FaHistory} variant="dark" onClick={() => setView(inHistory ? "list" : "history")}>{inHistory ? "Transactions" : "History"}</ListToolbar.Button>
        </ListToolbar>

        {inHistory ? (
          <>
            <MilikTable key="history" columns={HISTORY_COLUMNS} rows={history.rows} loading={historyLoading} renderRow={renderHistoryRow} empty="No changes recorded yet." tableFixed minWidth={1000} />
            <PaginationBar page={history.page} pages={Math.max(1, Math.ceil(history.total / 50))} total={history.total} pageSize={50} onPageChange={loadHistory} loading={historyLoading} label="changes" />
          </>
        ) : !hasFilter ? (
          <div className="flex flex-1 items-center justify-center p-12 text-center">
            <div>
              <p className="text-sm font-bold text-slate-700">Choose a property or tenant to start</p>
              <p className="mt-1 text-xs text-slate-500">Or search for a receipt, bill or payment reference. From here you can move a receipt to other bills, or count a transaction on another month's landlord statement.</p>
            </div>
          </div>
        ) : (
          <>
            {result?.truncated && (
              <p className="flex-none border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
                Only the newest {result.limit} receipts, invoices and notes are listed, and the totals cover just those. Choose a tenant or dates to see the rest.
              </p>
            )}
            <MilikTable
              key="list"
              columns={COLUMNS}
              rows={rows}
              rowKey="key"
              loading={loading}
              empty="No transactions match these filters."
              renderRow={renderRow}
              renderExpanded={renderExpanded}
              expandedKeys={expanded}
              onExpandedKeysChange={setExpanded}
              onRowClick={toggleRow}
              rowClassName={(row) => (row.closed || row.notCounted ? "opacity-60" : "")}
              renderActions={renderActions}
              actionsWidth={80}
              renderFooter={renderFooter}
              groupBy={(row) => row.groupKey}
              renderGroup={renderGroup}
              tableFixed
              minWidth={1150}
            />
            <PaginationBar page={currentPage} pages={pages} total={groups.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => setPageSize(Number(n))} loading={loading} label="tenants" />
          </>
        )}
      </div>

      {editRow && <EditStatementModal key={editRow.key} row={editRow} businessId={businessId} onClose={() => setEditRow(null)} onSaved={() => { setEditRow(null); loadList(); }} />}
      <ReceiptAllocationWorkspace
        receipt={allocateRow?.tx.receipt || null}
        onClose={() => setAllocateRow(null)}
        onSaved={(updated) => {
          toast.info(updated?.landlordMoves?.some((move) => !move.settledBy)
            ? "The landlord was already paid for this money. Their next statement puts it right."
            : "Redo the landlord statement for that month to show the new figures.");
          loadList();
        }}
        tenantName={allocateRow?.tx.tenantName || ""}
        locationLabel={[allocateRow?.tx.unitNumber, allocateRow?.tx.propertyName].filter(Boolean).join(" · ")}
        canReallocate
        canMoveToPrepayment
        startWithOverride
      />
    </DashboardLayout>
  );
}
